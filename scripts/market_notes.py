"""Dated chart commentary from the same observations as the downloadable tables."""
from datetime import datetime

ECONOMIES = {
    'us': ('US', 'USD', 'US dollars', 'United States'),
    'eu': ('Euro area', 'EUR', 'euros', 'Euro area'),
    'cn': ('China', 'CNY', 'yuan', 'China'),
    'jp': ('Japan', 'JPY', 'yen', 'Japan'),
}
PAGES = {'us':'us-m2', 'eu':'euro-area-m2', 'cn':'china-m2', 'jp':'japan-m2'}
SOURCES = {
    'us': """<h2>What does US M2 include?</h2>
    <p>The Federal Reserve adds small time deposits and retail money market fund balances to M1, which already includes savings deposits. This series uses seasonally adjusted monthly levels. US M2 enters the combined dollar total directly.</p>
    <p>Source · Federal Reserve Board, <a href="https://fred.stlouisfed.org/series/M2SL">H.6 money stock measures via FRED (M2SL)</a>. We divide billions of dollars by 1,000 to report trillions.</p>""",
    'eu': """<h2>How does euro area M2 differ from M3?</h2>
    <p>Euro area M2 includes currency, overnight deposits and deposits with a maturity of up to two years or a notice period of up to three months. M3 adds instruments such as money market fund shares. The euro area covers the countries that use the euro within the EU.</p>
    <p>Sources · European Central Bank <a href="https://www.ecb.europa.eu/stats/money_credit_banking/monetary_aggregates/html/index.en.html">definitions</a> and <a href="https://data.ecb.europa.eu/data/datasets/BSI/BSI.M.U2.Y.V.M20.X.1.U2.2300.Z01.E">adjusted monthly M2</a>. We multiply trillions of euros by <a href="https://fred.stlouisfed.org/series/DEXUSEU">dollars per euro</a>.</p>""",
    'cn': """<h2>How is China’s M2 measured?</h2>
    <p>The People’s Bank of China reports a month-end balance in yuan. A rise in this balance can coincide with a fall in its dollar value when the yuan weakens. Compare the two columns for the same month to separate those effects.</p>
    <p>Sources · People’s Bank of China figures via <a href="https://data.eastmoney.com/cjsj/hbgyl.html">Eastmoney</a> and <a href="https://chinadata.live/data/china-m2-money-supply/">ChinaData</a>. We convert units of 100 million yuan to trillions, then divide by <a href="https://fred.stlouisfed.org/series/DEXCHUS">yuan per dollar</a>.</p>""",
    'jp': """<h2>What does Japan’s monthly average measure?</h2>
    <p>The Bank of Japan series shown here averages outstanding balances across the month. A change late in the month has less influence on this average than on a single closing balance. The exchange rate used for comparison is a separate observation near month-end.</p>
    <p>Source · Bank of Japan <a href="https://www.stat-search.boj.or.jp/ssi/mtshtml/mam1nam2m2mo.html">M2 average balances (MAM1NAM2M2MO)</a>. We convert units of 100 million yen to trillions, then divide by <a href="https://fred.stlouisfed.org/series/DEXJPUS">yen per dollar</a>.</p>""",
}


def pretty(month):
    return datetime.strptime(month, '%Y-%m').strftime('%B %Y')


def previous(month, offset):
    year, num = map(int, month.split('-'))
    year, num = divmod(year * 12 + num - 1 - offset, 12)
    return f'{year:04}-{num+1:02}'


def movement(now, before):
    pct = round((now / before - 1) * 100, 2)
    if not pct:
        return 'was virtually unchanged'
    return f'{"rose" if pct>0 else "fell"} {abs(pct):.2f}%'


def comparison(month, series, label):
    changes = []
    for lag in (1, 12):
        base = previous(month, lag)
        if base in series:
            changes.append(f'{movement(series[month],series[base])} from {pretty(base)}')
    return label+' '+' and '.join(changes)+'.' if changes else ''


def region_links(current=None):
    links = [('global-m2','Global M2'), *((PAGES[k],v[0]) for k,v in ECONOMIES.items())]
    return '<nav class="economies" aria-label="M2 by economy">'+''.join(
        f'<a href="/markets/{slug}/"'+(' aria-current="page"' if slug==current else '')+f'>{name}</a>'
        for slug,name in links)+'</nav>'


def regional_chart(key, hist, totals):
    name, code, units, place = ECONOMIES[key]
    column = list(ECONOMIES).index(key)+2
    labels = ['Month', f'M2 ({code} T)', 'Share (%)']
    if key!='us':
        labels.append('USD value (USD T)')
    rows = []
    for row in totals:
        m, total = row[:2]
        usd = row[column]
        local = hist[key][m]
        rows.append([m,local,round(100*usd/total,5)]+([usd] if key!='us' else []))
    location = {'us':'the United States', 'eu':'the euro area'}.get(key,place)
    lead = f'In {pretty(m)}, M2 in {location} totaled {local:,.2f} trillion {units}.'
    lead += f' It accounted for {rows[-1][2]:.1f}% of the four economies’ combined M2 in US dollars.'
    change = comparison(m, {r[0]:r[1] for r in rows}, 'M2 in '+units)
    fx = ''
    if key!='us':
        fx = f' The dollar equivalent was ${usd:.2f} trillion. '+comparison(m,{r[0]:r[column] for r in totals},'Its dollar value')
        fx += ' Conversions use the last available monthly rate from FRED, with Yahoo Finance as a fallback.'
    notes = f"""<h2>How did M2 change in {pretty(m)}?</h2>
    <p>{change}{fx}</p>{SOURCES[key]}
    <h2>How is the share calculated?</h2>
    <p>We divide the dollar value by the <a href="/markets/global-m2/">combined M2 of the US, euro area, China and Japan</a> in the same month. These charts use the latest month available across all four economies and exchange rates. Individual releases can be newer. Revisions can change past values.</p>"""
    return rows, labels, lead, notes


def global_notes(hist, rows):
    m, total = rows[-1][:2]
    annual = previous(m,12)
    change = comparison(m,{r[0]:r[1] for r in rows},'Combined M2 in dollars')
    text = f"""<h2>Is global M2 rising or falling?</h2>
    <p>In {pretty(m)}, the four economies held an estimated ${total:.2f} trillion in broad money. {change} This measure tracks one aspect of global liquidity. It excludes other economies and does not measure trading volume or cash moving into markets.</p>"""
    if all(annual in hist[k] for k in ECONOMIES):
        text += f'<h2>Where did money supply grow?</h2><p>The figures below compare {pretty(m)} with {pretty(annual)} in each economy’s own currency.</p><ul>'
        for k,(_,_,_,name) in ECONOMIES.items():
            text += f'<li><a href="/markets/{PAGES[k]}/">{name}</a> · M2 {movement(hist[k][m],hist[k][annual])}.</li>'
        text += '</ul>'
    return text+f'<p><a href="global-m2.csv" download>Download historical Global M2 data (CSV)</a> from {pretty(rows[0][0])} through {pretty(m)}, or <a href="/markets/m2-vs-bitcoin/">compare Global M2 with Bitcoin</a>.</p>'


def bitcoin_notes(rows):
    m, total, price = rows[-1]
    data = {r[0]: r for r in rows}
    base = previous(m,12)
    if base not in data:
        base = rows[0][0]
    _,old,btc = data[base]
    return f"""<h2>How did Bitcoin compare with Global M2?</h2>
    <p>From {pretty(base)} to {pretty(m)}, <a href="/markets/global-m2/">Global M2</a> in dollars {movement(total,old)}. Over the same period, the dollar price of Bitcoin {movement(price,btc)}. The comparison uses the same calendar months for both series, with no time shift.</p>"""


def gold_notes(rows, source):
    m, value = rows[-1]
    if value:
        action = f'investors {"added" if value>0 else "withdrew"} a net ${abs(value):g} billion'
    else:
        action = 'net flows were zero'
    net = round(sum(v for _,v in rows),3)
    balance = f'${abs(net):g} billion in net {"inflows" if net>0 else "outflows"}' if net else 'zero net flows'
    return f"""<h2>Are investors adding to gold ETFs?</h2>
    <p>In <a href="{source}">{pretty(m)}</a>, {action} across physically backed gold ETFs worldwide. Across the {len(rows)} reported months from {pretty(rows[0][0])} through {pretty(m)}, the rounded monthly figures sum to {balance}.</p>"""
