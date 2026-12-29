"""Refresh validated static data. A failed source keeps its last good edition."""

import argparse
import json
import math
import re
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urljoin, urlsplit

import requests
from bs4 import BeautifulSoup

from market_data import FACTORS, POOLS, build

ICI = "https://www.ici.org/research/stats/combined_flows"
TREASURY = "https://home.treasury.gov/news/press-releases/"
TIC_ARCHIVE = ("https://home.treasury.gov/data/treasury-international-capital-tic-system/"
               "tic-press-releases-by-topic/")
GOLD = "https://www.gold.org/goldhub/research/gold-etfs-holdings-and-flows/"
NUMBER = r"[−+\-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?"


def fetch(url, **kwargs):
    response = requests.get(url, timeout=18, **kwargs)
    response.raise_for_status()
    return BeautifulSoup(response.text, "html.parser")


def number(value):
    return float(value.replace(",", "").replace("−", "-"))


def parse_ici(page):
    fields = {"domestic": "domestic", "world": "world", "bond": "bond", "commodity": "commodity"}
    for table in page.find_all("table"):
        rows = [[cell.get_text(" ", strip=True) for cell in row.find_all(["th", "td"])]
                for row in table.find_all("tr")]
        rows = [row for row in rows if len(row) >= 2]
        dated = [(row, index, value) for row in rows for index, value in enumerate(row)
                 if re.fullmatch(r"\d{1,2}/\d{1,2}/\d{4}", value)]
        if not dated:
            continue
        header, column, label = max(dated, key=lambda item: datetime.strptime(item[2], "%m/%d/%Y"))
        period = datetime.strptime(label, "%m/%d/%Y").date().isoformat()
        values = {}
        for row in rows:
            key = fields.get(row[0].lower())
            # Some versions omit an empty heading for the row labels.
            data_column = column + (len(row) - len(header))
            if key and 0 < data_column < len(row) and re.fullmatch(NUMBER, row[data_column]):
                values[key] = number(row[data_column]) / 1000
        if values.keys() == fields.keys():
            return {"period": period, "url": ICI, "values": values}
    raise ValueError("weekly flow table did not have the expected dates and categories")


def parse_treasury(page, url):
    paragraphs = [p.get_text(" ", strip=True) for p in page.find_all("p")]
    text = " ".join(paragraphs)
    period = re.search(r"\(TIC\) data for ([A-Za-z]+ \d{4})\b", text)
    if not period:
        raise ValueError("TIC reporting month missing")
    values = {}
    for key, resident, region in (
        ("foreignBuyingUs", "Foreign residents", "U.S."),
        ("usBuyingForeign", "U.S. residents", "foreign"),
    ):
        section = re.search(
            rf"{re.escape(resident)}\s+(increased|decreased)\s+their holdings of"
            rf"\s+long-term\s+{re.escape(region)}\s+securities(?:\s+in\s+[A-Za-z]+)?[;,.]\s*"
            rf"(?:with\s+|their\s+)?net\s+(purchases|sales)(?:\s+were|\s+of)?\s+\$({NUMBER})\s+billion",
            text, re.IGNORECASE,
        )
        if not section:
            raise ValueError(f"TIC net purchases missing for {resident}")
        values[key] = abs(number(section[3])) * (-1 if section[2].lower() == "sales" else 1)
    return {"period": datetime.strptime(period[1], "%B %Y").strftime("%Y-%m"),
            "url": url, "values": values}


def latest_treasury():
    for params in ({"title": "Treasury International Capital Data for"}, None):
        try:
            page = fetch(TREASURY, params=params)
        except requests.RequestException:
            continue
        for link in page.find_all("a", href=True):
            if not link.get_text(" ", strip=True).lower().startswith("treasury international capital data for "):
                continue
            url = urljoin(TREASURY, link["href"])
            if urlsplit(url).hostname == "home.treasury.gov" and url.startswith(TREASURY):
                return parse_treasury(fetch(url), url)
    # The latest monthly release often scrolls off the main Treasury listing.
    archive = fetch(TIC_ARCHIVE)
    for section in archive.find_all("p"):
        if not section.get_text(" ", strip=True).lower().startswith("previous releases"):
            continue
        for link in section.find_all("a", href=True):
            if not re.fullmatch(r"\d{1,2}/\d{1,2}/\d{4}", link.get_text(strip=True)):
                continue
            url = urljoin(TIC_ARCHIVE, link["href"]).rstrip("/") + "/"
            if url.startswith(TREASURY):
                return parse_treasury(fetch(url), url)
    raise ValueError("no monthly TIC press release in the Treasury listing or archive")


def parse_gold(page, url):
    title = next((h.get_text(" ", strip=True) for h in page.find_all("h1")
                  if h.get_text(" ", strip=True).startswith("Gold ETF Flows:")), "")
    period = re.fullmatch(r"Gold ETF Flows:\s*([A-Za-z]+ \d{4})", title)
    if not period:
        raise ValueError("gold ETF reporting month missing")
    text = re.sub(r"\s+", " ", page.get_text(" ", strip=True))
    # Use an explicitly global USD value from the publisher's report, not regional flows or AUM.
    match = re.search(
        rf"Global (?:physically[- ]backed )?gold ETFs(?:\s+\d+)?\s+"
        rf"(?:attracted|recorded|saw|continued to expand, adding|added|lost|shed)\s+"
        rf"(?:(?:(?:net|modest|strong|small|significant|slight)\s+)*(?:inflows|outflows) of\s+)?US\$({NUMBER})\s*(?:bn|billion)\b"
        rf"([^.!?]{{0,45}})",
        text, re.IGNORECASE,
    )
    if not match:
        raise ValueError("global gold ETF dollar flow not identified")
    phrase = match[0].lower()
    flow = number(match[1])
    if re.search(r"\b(?:lost|shed|outflow[s]?)\b", phrase):
        flow = -abs(flow)
    aum = re.search(rf"\b(?:their AUM|assets under management \(AUM\))\s+"
                    rf"(fell|dropped|declined|rose|increased|grew)\s+({NUMBER})%", text, re.IGNORECASE)
    values = {"netFlow": flow}
    if aum:
        values["aumChange"] = abs(number(aum[2])) * (-1 if aum[1].lower() in {"fell", "dropped", "declined"} else 1)
    return {"period": datetime.strptime(period[1], "%B %Y").strftime("%Y-%m"),
            "url": url, "values": values}


def latest_gold(today):
    # The article path is keyed to release month, while the h1 identifies the data month.
    url = GOLD + today.strftime("%Y/%m")
    try:
        return parse_gold(fetch(url), url)
    except requests.HTTPError as error:
        if error.response is None or error.response.status_code != 404:
            raise
    last_month = today.replace(day=1) - timedelta(days=1)
    url = GOLD + last_month.strftime("%Y/%m")
    return parse_gold(fetch(url), url)


def read_json(path):
    return json.loads(path.read_text()) if path.is_file() else {}


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    pending = path.with_suffix(".tmp")
    pending.write_text(json.dumps(data, allow_nan=False, separators=(",", ":")) + "\n")
    pending.replace(path)


def validate_market(candidate, previous):
    dates = candidate["dates"]
    if len(dates) < 22 or dates != sorted(set(dates)):
        raise ValueError("invalid or incomplete market date series")
    if previous.get("dates") and dates[-1] < previous["dates"][-1]:
        raise ValueError("market date would move backwards")
    for key, column, definitions in (("pools", "sizes", POOLS), ("factors", "values", FACTORS)):
        series = candidate[key]
        if {entry["id"] for entry in series} != {entry["id"] for entry in definitions}:
            raise ValueError(f"incomplete market {key}; keeping the previous snapshot")
        for entry in series:
            values = entry[column]
            if (len(values) != len(dates) or not all(math.isfinite(value) for value in values)
                    or (key == "pools" and min(values) <= 0)):
                raise ValueError(f"invalid series: {entry['id']}")


def refresh_snapshot(directory, now, force=False):
    path = directory / "snapshot.json"
    previous = read_json(path)
    updated = previous.get("updated")
    if not force and updated and now - datetime.fromisoformat(updated) < timedelta(hours=22):
        print("Market snapshot is recent; keeping it until the next daily refresh.")
        return
    try:
        candidate = build()
        validate_market(candidate, previous)
        write_json(path, candidate)
        print(f"Market snapshot refreshed through {candidate['dates'][-1]}.")
    except Exception as error:
        print(f"::warning::Market refresh failed; keeping the previous snapshot: {error}")


def refresh_reports(directory, now, force=False):
    path = directory / "reports.json"
    reports = read_json(path)
    checked = reports.get("checkedAt")
    if not force and checked and now - datetime.fromisoformat(checked) < timedelta(hours=22):
        print("Publisher releases were checked recently.")
        return
    failed = []
    for key, read in (
        ("ici", lambda: parse_ici(fetch(ICI))),
        ("treasury", latest_treasury),
        ("gold", lambda: latest_gold(now.date())),
    ):
        try:
            release = read()
            current = reports.get(key, {})
            if release["period"] < current.get("period", ""):
                raise ValueError(f"source returned older reporting period {release['period']}")
            reports[key] = release
            print(f"{key}: reporting period {release['period']}.")
        except (requests.RequestException, ValueError) as error:
            failed.append(key)
            print(f"::warning::{key} refresh failed; keeping its previous release: {error}")
    reports["checkedAt"] = now.isoformat(timespec="seconds")
    reports["failed"] = failed
    write_json(path, reports)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path("site/markets/data"))
    parser.add_argument("--force", action="store_true", help="refresh all sources even if the snapshot or release check is recent")
    args = parser.parse_args()
    now = datetime.now(timezone.utc)
    refresh_snapshot(args.data_dir, now, args.force)
    refresh_reports(args.data_dir, now, args.force)


if __name__ == "__main__":
    main()
