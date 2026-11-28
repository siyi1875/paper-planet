"""Assemble market proxy values for the Paper Planet static snapshot."""

import csv
import io
import json
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone

UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) M2Flow/1.0"

TROY_OZ_PER_TONNE = 32150.7466
GOLD_ABOVE_GROUND_TONNES = 219_500  # WGC estimate, end-2025 + mine supply

# ---------------------------------------------------------------- pool config
# size(t) = anchor_size × price(t) / price(latest)   for market pools
# size(t) = local_money_stock × fx(t)                for currency pools
POOLS = [
    # id, name, group, proxy ticker, anchor size (USD tn) / local stock, note
    dict(id="usd", name="US Dollar", group="currency", kind="fred_m2",
         note="US M2 money stock (FRED M2SL), interpolated daily"),
    dict(id="eur", name="Euro", group="currency", kind="fx", ticker="EURUSD=X",
         local=16.3, invert=False, note="Euro-area M2 ≈ €16.3tn, valued in USD"),
    dict(id="cny", name="Yuan", group="currency", kind="fx", ticker="CNY=X",
         local=350.0, invert=True, note="China M2 ≈ ¥350tn, valued in USD"),
    dict(id="jpy", name="Yen", group="currency", kind="fx", ticker="JPY=X",
         local=1280.0, invert=True, note="Japan M2 ≈ ¥1,280tn, valued in USD"),
    dict(id="gbp", name="Pound", group="currency", kind="fx", ticker="GBPUSD=X",
         local=3.1, invert=False, note="UK M4 ≈ £3.1tn, valued in USD"),
    dict(id="useq", name="US Stocks", group="risk", kind="scaled", ticker="^GSPC",
         anchor=68.0, note="US listed equity ≈ $68tn, moves with the S&P 500"),
    dict(id="wleq", name="World Stocks", group="risk", kind="scaled", ticker="ACWX",
         anchor=72.0, note="Non-US equity ≈ $72tn, moves with ACWX"),
    dict(id="crypto", name="Crypto", group="risk", kind="crypto",
         note="Total crypto market cap (CoinGecko), history from BTC/ETH"),
    dict(id="ust", name="Treasuries", group="safe", kind="scaled", ticker="GOVT",
         anchor=30.5, note="Marketable US Treasuries ≈ $30.5tn, moves with GOVT"),
    dict(id="gbond", name="World Bonds", group="safe", kind="scaled", ticker="BNDX",
         anchor=105.0, note="Non-US bonds ≈ $105tn, moves with BNDX"),
    dict(id="gold", name="Gold", group="safe", kind="gold", ticker="GC=F",
         note=f"{GOLD_ABOVE_GROUND_TONNES:,} t above-ground gold × COMEX price"),
    dict(id="cmdty", name="Commodities", group="real", kind="scaled", ticker="DBC",
         anchor=6.0, note="Investable commodities ≈ $6tn, moves with DBC basket"),
]

FACTORS = [
    dict(id="vix", name="Fear (VIX)", ticker="^VIX", unit="", fmt=1),
    dict(id="tnx", name="US 10Y yield", ticker="^TNX", unit="%", fmt=2),
    dict(id="dxy", name="Dollar index", ticker="DX-Y.NYB", unit="", fmt=1),
    dict(id="oil", name="Crude oil", ticker="CL=F", unit="$", fmt=1),
    dict(id="copper", name="Copper", ticker="HG=F", unit="$", fmt=2),
    dict(id="ffr", name="Fed funds", fred="DFF", unit="%", fmt=2),
    dict(id="m2yoy", name="US M2 growth", unit="% y/y", fmt=1),
]

# ------------------------------------------------------------------- fetchers
def http_get(url, timeout=15):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8")


def yahoo(ticker, rng="6mo"):
    url = (f"https://query1.finance.yahoo.com/v8/finance/chart/"
           f"{urllib.request.quote(ticker)}?range={rng}&interval=1d")
    d = json.loads(http_get(url))["chart"]["result"][0]
    off = d["meta"].get("gmtoffset", 0)
    out, last_day = {}, None
    closes = d["indicators"]["quote"][0]["close"]
    for ts, c in zip(d.get("timestamp", []), closes):
        last_day = datetime.fromtimestamp(ts + off, tz=timezone.utc).date().isoformat()
        if c is not None:
            out[last_day] = float(c)
    live = d["meta"].get("regularMarketPrice")
    if live and last_day:  # the latest (possibly still-open) bar = latest tick
        out[last_day] = float(live)
    return out


def fred(series, start):
    txt = http_get(f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={series}&cosd={start}")
    out = {}
    for row in csv.DictReader(io.StringIO(txt)):
        k = [c for c in row if c != "observation_date" and c.upper() != "DATE"][0]
        dk = row.get("observation_date") or row.get("DATE")
        try:
            out[dk] = float(row[k])
        except (ValueError, TypeError):
            pass
    return out


def coingecko_total():
    d = json.loads(http_get("https://api.coingecko.com/api/v3/global"))["data"]
    return d["total_market_cap"]["usd"] / 1e12, d["market_cap_percentage"].get("btc")


# ---------------------------------------------------------------- assembling
def ffill(series, dates):
    """Align a {date: value} dict onto `dates`, forward/back-filling gaps."""
    keys = sorted(series)
    out, j, last = [], 0, None
    for d in dates:
        while j < len(keys) and keys[j] <= d:
            last = series[keys[j]]
            j += 1
        out.append(last)
    first = next((v for v in out if v is not None), None)
    return [first if v is None else v for v in out]


def interp_monthly(series, dates):
    """FRED monthly averages → smooth daily curve (anchored mid-month)."""
    pts = sorted((date.fromisoformat(k) + timedelta(days=14), v) for k, v in series.items())
    if len(pts) >= 2:  # extrapolate one month past the last print
        (d1, v1), (d2, v2) = pts[-2], pts[-1]
        pts.append((d2 + (d2 - d1), v2 + (v2 - v1)))
        pts.append((d2 + 2 * (d2 - d1), v2 + 2 * (v2 - v1)))
    out = []
    for ds in dates:
        d = date.fromisoformat(ds)
        val = pts[-1][1]
        for (a, va), (b, vb) in zip(pts, pts[1:]):
            if a <= d <= b:
                val = va + (vb - va) * (d - a).days / max(1, (b - a).days)
                break
        else:
            if d < pts[0][0]:
                val = pts[0][1]
        out.append(val)
    return out


def build():
    t0 = time.time()
    tickers = sorted({p["ticker"] for p in POOLS if "ticker" in p}
                     | {f["ticker"] for f in FACTORS if "ticker" in f}
                     | {"BTC-USD", "ETH-USD"})
    start = (date.today() - timedelta(days=500)).isoformat()
    errors = []

    def safe(fn, *a):
        try:
            return fn(*a)
        except Exception as e:  # noqa: BLE001
            errors.append(f"{a[0] if a else fn.__name__}: {e}")
            return None

    with ThreadPoolExecutor(max_workers=10) as ex:
        yf = dict(zip(tickers, ex.map(lambda t: safe(yahoo, t), tickers)))
        m2 = ex.submit(safe, fred, "M2SL", start)
        ffr = ex.submit(safe, fred, "DFF", start)
        cg = ex.submit(safe, coingecko_total)
        m2, ffr, cg = m2.result(), ffr.result(), cg.result()

    # calendar = US equity trading days (the market's heartbeat)
    spine = yf.get("^GSPC") or yf.get("ACWX")
    if not spine:
        raise RuntimeError("no market data: " + "; ".join(errors))
    dates = sorted(spine)[-130:]
    # crypto & FX never sleep: extend past the last stock session (weekends,
    # holidays) so "today" always exists, with closed markets simply flat.
    dates += sorted(d for d in (yf.get("BTC-USD") or {}) if d > dates[-1])

    pools_out = []
    for p in POOLS:
        sizes = None
        k = p["kind"]
        if k == "scaled" and yf.get(p["ticker"]):
            s = ffill(yf[p["ticker"]], dates)
            sizes = [p["anchor"] * v / s[-1] for v in s]
        elif k == "fx" and yf.get(p["ticker"]):
            s = ffill(yf[p["ticker"]], dates)
            sizes = [p["local"] / v if p["invert"] else p["local"] * v for v in s]
        elif k == "gold" and yf.get(p["ticker"]):
            s = ffill(yf[p["ticker"]], dates)
            sizes = [GOLD_ABOVE_GROUND_TONNES * TROY_OZ_PER_TONNE * v / 1e12 for v in s]
        elif k == "crypto" and yf.get("BTC-USD"):
            btc = ffill(yf["BTC-USD"], dates)
            eth = ffill(yf["ETH-USD"], dates) if yf.get("ETH-USD") else btc
            total = cg[0] if cg else 2.2
            sizes = [total * (0.72 * b / btc[-1] + 0.28 * e / eth[-1]) for b, e in zip(btc, eth)]
        elif k == "fred_m2" and m2:
            sizes = [v / 1000 for v in interp_monthly(m2, dates)]
        if sizes is None:
            errors.append(f"pool {p['id']} unavailable")
            continue
        pools_out.append({key: p[key] for key in ("id", "name", "group", "note")}
                         | {"proxy": p.get("ticker", "FRED M2SL" if k == "fred_m2" else "CoinGecko"),
                            "sizes": [round(v, 5) for v in sizes]})

    factors_out = []
    for f in FACTORS:
        vals = None
        if "ticker" in f and yf.get(f["ticker"]):
            vals = ffill(yf[f["ticker"]], dates)
        elif f.get("fred") == "DFF" and ffr:
            vals = ffill(ffr, dates)
        elif f["id"] == "m2yoy" and m2:
            ks = sorted(m2)
            yoy = {ks[i]: (m2[ks[i]] / m2[ks[i - 12]] - 1) * 100 for i in range(12, len(ks))}
            vals = ffill({(date.fromisoformat(k) + timedelta(days=45)).isoformat(): v
                          for k, v in yoy.items()}, dates)
        if vals:
            factors_out.append({key: f[key] for key in ("id", "name", "unit", "fmt")}
                               | {"values": [round(v, 4) for v in vals]})

    return {
        "updated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "dates": dates,
        "pools": pools_out,
        "factors": factors_out,
        "meta": {"btcDominance": cg[1] if cg else None,
                 "cryptoTotal": cg[0] if cg else None,
                 "buildSeconds": round(time.time() - t0, 2),
                 "errors": errors},
    }
