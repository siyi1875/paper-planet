"""Publish standalone chart pages, regional globes and dated replay links."""
import csv
import hashlib
import json
import re
from datetime import date, datetime, timedelta
from html import escape as h
from pathlib import Path

from country_editions import countries
from chart_research import bitcoin_research, m2_research
from market_notes import (ECONOMIES, PAGES, bitcoin_notes, global_notes, gold_notes,
                          pretty, region_links, regional_chart)
from render_summaries import SITE, edition, insert

ORIGIN = "https://paperplanet.app"
DATA = SITE / 'markets/data'
NEWS = SITE / 'data'
NAMES = {'global-m2':'Global M2', 'm2-vs-bitcoin':'M2 vs Bitcoin', 'gold-etf-flows':'Gold ETF flows'}
REGIONS = {'europe':'Europe','asia':'Asia','africa':'Africa','north_america':'North America',
           'south_america':'South America','oceania':'Oceania'}
GOLD = "https://www.gold.org/goldhub/research/gold-etfs-holdings-and-flows/"
# Rounded monthly figures (USD billions) from the linked WGC monthly summaries.
BASE_GOLD = dict(zip([f'2026-{i:02}' for i in range(1,12)], [19,5.3,-12,6.6,-2,-8.9,3,18,10,2.7,-1.6]))


def read(path):
    return json.loads(path.read_bytes()) if path.is_file() else {}


def save(path, data):
    path.write_text(json.dumps(data, allow_nan=False, separators=(',',':'))+'\n',encoding='utf8')


def next_month(m):
    return (date.fromisoformat(m+'-01')+timedelta(days=32)).strftime('%Y/%m')


def m2_rows(history):
    keys = 'us eu cn jp eur cny jpy'.split()
    dates = sorted(set.intersection(*(set(history.get(k, {})) for k in keys)))
    rows = []
    for m in dates:
        us,eu,cn,jp,eur,cny,jpy = [history[k][m] for k in keys]
        parts = [us,eu*eur,cn/cny,jp/jpy]
        rows.append([m,round(sum(parts),6),*[round(v,6) for v in parts]])
    return rows


def flows():
    saved = read(DATA/'gold.json')
    data = {**BASE_GOLD,**saved}
    report = read(DATA/'reports.json').get('gold',{})
    if report and report['url'].rstrip('/') == GOLD+next_month(report['period']):
        data[report['period']] = report['values']['netFlow']
    save(DATA/'gold.json',data)
    return [[m,v] for m,v in sorted(data.items())]


def section_nav(current):
    """One set of crawlable links for the globe, map and generated data pages."""
    links = {'/':'World','/markets/':'Markets',**{f'/markets/{k}/':v for k,v in NAMES.items()}}
    short = {'M2 vs Bitcoin':'M2 vs BTC','Gold ETF flows':'Gold ETFs'}
    items = []
    for url, label in links.items():
        active = ' aria-current="page"' if current==url else ''
        text = label
        if label in short:
            text = f'<span class="long-label">{label}</span><span class="short-label">{short[label]}</span>'
        items.append(f'<a href="{url}" aria-label="{label}"{active}>{text}</a>')
    return '<nav class="section-nav" aria-label="Sections">'+''.join(items)+'</nav>'


def wordmark():
    src = (SITE/'markets/index.html').read_text()
    return re.search('<a href="../" class="wordmark".*?</a>',src)[0].replace('href="../"','href="/"')


def simple_header():
    return '<header class="masthead">'+wordmark()+section_nav(None)+'</header>'


def asset_version(filename):
    return hashlib.sha256((SITE/filename).read_bytes()).hexdigest()[:12]


def write_chart(slug, title, lead, labels, rows, notes, economy=None, research=("", None)):
    path = SITE/'markets'/slug
    path.mkdir(exist_ok=True)
    with (path/(slug+'.csv')).open('w', newline='') as stream:
        csv.writer(stream).writerows([labels,*rows])
    panel, calculations = research
    if calculations:
        with (path/'analysis.csv').open('w', newline='') as stream:
            csv.writer(stream).writerows(calculations)
    gold = slug=='gold-etf-flows'
    compare = slug=='m2-vs-bitcoin'
    when = rows[-1][0]
    table = []
    for m,*values in reversed(rows):
        cells = [f'<td>{v:,.2f}</td>' for v in values]
        if gold:
            cells.append(f'<td><a href="{GOLD+next_month(m)}">Report ↗</a></td>')
        table.append(f'<tr><th scope="row">{m}</th>{"".join(cells)}</tr>')
    headings = [x.split(' (')[0] for x in labels] + (['Source'] if gold else [])
    legend = ('Net flows · USD billions' if gold else 'Change since the first month shown' if compare else 'Money supply · USD trillions')
    caption = 'USD trillions for M2 and USD per bitcoin' if compare else legend
    active = slug
    unit = ''
    display = {'global-m2':'Global <em>M2</em>', 'm2-vs-bitcoin':'M2 <em>vs</em> Bitcoin',
               'gold-etf-flows':'Gold ETF <em>flows</em>'}.get(slug)
    if economy:
        name, unit, _, _ = ECONOMIES[economy]
        active = 'global-m2'
        display = f'{name} <em>M2</em>'
        legend = f'Money supply · {unit} trillions'
        caption = f'{unit} trillions · share of four-region M2 (%)'+(' · USD trillions' if unit!='USD' else '')
        headings = labels
    url = f'{ORIGIN}/markets/{slug}/'
    schema = {
        '@context':'https://schema.org', '@type':'Dataset', 'name':title, 'url':url,
        'description':lead, 'temporalCoverage':rows[0][0]+'/'+when,
        'variableMeasured':labels[1:], 'isAccessibleForFree':True,
        'creator':{'@type':'Organization','name':'Paper Planet','url':ORIGIN+'/'},
        'distribution':{'@type':'DataDownload','encodingFormat':'text/csv','contentUrl':url+slug+'.csv'}
    }
    body = (Path(__file__).parent/'chart.html').read_text()
    from string import Template
    html = Template(body).substitute(
        slug=slug,title=h(title),lead=h(lead),brand=wordmark(),nav=section_nav('/markets/'+active+'/'),
        period=pretty(when),legend=legend,caption=caption,research=panel,notes=notes,unit=unit,display=display,
        schema=json.dumps(schema,ensure_ascii=False).replace('<',r'\u003c'),
        related=region_links(slug) if active=='global-m2' else '',
        css=asset_version('markets/charts.css'),js=asset_version('markets/charts.js'),
        dataset=json.dumps(rows,allow_nan=False),heads=''.join(f'<th scope="col">{s}</th>' for s in headings),
        table=''.join(table))
    (path/'index.html').write_text(html)


MONEY = """
<h2>Which economies are included?</h2>
<p>Paper Planet combines four monthly M2 series. M2 measures broad money, including deposits that can be converted into cash. National definitions, seasonal adjustments and reporting conventions vary. This total covers four economies and excludes the UK’s M4.</p>
<p>We multiply euro balances by dollars per euro and divide yuan and yen balances by their respective rates per dollar. We use the last available exchange rate in each month. A stronger dollar can reduce the total even when local money stocks grow.</p>
<h2>Where do the figures come from?</h2>
<p>We use <a href="https://fred.stlouisfed.org/series/M2SL">US M2 from FRED</a>,
<a href="https://data.ecb.europa.eu/data/datasets/BSI/BSI.M.U2.Y.V.M20.X.1.U2.2300.Z01.E">euro area M2 from the ECB</a>,
People’s Bank of China figures via <a href="https://data.eastmoney.com/cjsj/hbgyl.html">Eastmoney</a> and
<a href="https://chinadata.live/data/china-m2-money-supply/">ChinaData</a>, and
<a href="https://www.stat-search.boj.or.jp/ssi/mtshtml/mam1nam2m2mo.html">Bank of Japan monthly averages</a>.
US and euro area series include seasonal adjustments. Exchange rates come from FRED
(<a href="https://fred.stlouisfed.org/series/DEXUSEU">EUR</a>,
<a href="https://fred.stlouisfed.org/series/DEXCHUS">CNY</a>,
<a href="https://fred.stlouisfed.org/series/DEXJPUS">JPY</a>) with Yahoo Finance as a fallback.</p>
<p>The latest common month depends on all four releases. Historical data can be revised. The <a href="/markets/">daily map</a> uses approximate local stocks outside the US and daily exchange rates, so its estimates will differ.</p>"""


def charts():
    hist = read(DATA/'history.json')
    rows = m2_rows(hist)
    if len(rows)<13:
        raise ValueError("Insufficient common M2 history. Preserve the last published site.")
    m,total,*parts = rows[-1]
    prev = {r[0]:r[1] for r in rows}.get(str(int(m[:4])-1)+m[4:])
    lead = f'Combined M2 in the US, euro area, China and Japan reached an estimated ${total:.2f} trillion in {pretty(m)}.'
    if prev:
        lead += f' That was {abs(total/prev-1):.1%} {"higher" if total>prev else "lower"} than a year earlier.' if total!=prev else ''
    write_chart('global-m2','Global M2 Money Supply Tracker & Historical Data',lead,
        ['Month','Total (USD T)','US (USD T)','Euro area (USD T)','China (USD T)','Japan (USD T)'],rows,global_notes(hist,rows)+MONEY,
        research=m2_research(hist,rows))
    for key,slug in PAGES.items():
        observations, labels, summary, notes = regional_chart(key,hist,rows)
        title = f'{ECONOMIES[key][0]} M2 Money Supply Chart & Historical Data'
        write_chart(slug,title,summary,labels,observations,notes,economy=key)
    duo = [[d,v,hist['btc'][d]] for d,v,*_ in rows if d in hist.get('btc',{})]
    if len(duo)<13:
        raise ValueError('Insufficient matching Bitcoin history.')
    m,val,price=duo[-1]
    write_chart('m2-vs-bitcoin','Global M2 vs Bitcoin Chart & Monthly Data',
        f'In {pretty(m)}, four-region M2 totaled ${val:.2f} trillion. The last available Bitcoin price that month was ${price:,.0f}.',
        ['Month','M2 (USD T)','Bitcoin (USD)'],duo, bitcoin_notes(duo)+"""
        <h2>How do I read the Bitcoin and M2 chart?</h2>
        <p>Both lines start at zero percent for the selected period. Each subsequent point shows the change from that starting value. Shorten the period to see how a different starting month changes the comparison. A shared direction alone cannot establish a causal link.</p>
        <p>Bitcoin uses the last available USD observation of each month from <a href="https://fred.stlouisfed.org/series/CBBTCUSD">Coinbase via FRED</a>, with Yahoo Finance as a fallback. M2 is shown by observation month. Those figures become available later, so this chart cannot show what investors knew in real time.</p>""",
        research=bitcoin_research(duo))
    gold = flows()
    m,value = gold[-1]
    lead = (f'Physically backed gold ETFs worldwide recorded ${abs(value):g} billion in net {"inflows" if value>0 else "outflows"} in {pretty(m)}.'
            if value else f'Global gold ETFs recorded zero net flows in {pretty(m)}.')
    write_chart('gold-etf-flows','Global Gold ETF Flows – Monthly Inflows & Outflows',lead,['Month','Net flow (USD billions)'],gold, gold_notes(gold,GOLD+next_month(m))+"""
        <h2>How can money flow in while assets fall?</h2>
        <p>Net flows measure investor additions less withdrawals. The value of gold already in a fund also changes with its price. In <a href="https://www.gold.org/goldhub/research/gold-etfs-holdings-and-flows/2026/11">October 2026</a>, global gold ETFs took in $2.7 billion while the value of their assets fell 6%.</p>
        <h2>How to read the bars</h2>
        <p>Bars above zero indicate inflows and bars below indicate outflows. Each month links to the <a href="https://www.gold.org/goldhub/data/gold-etfs-holdings-and-flows">World Gold Council</a> report published the following month. Figures use the rounded global totals in the monthly summaries. Missing months are omitted. The latest available figure stays in place until we can verify another report.</p>""")
    print(f'M2 {rows[0][0]} to {rows[-1][0]} ({len(rows)} months), BTC {len(duo)}, gold {len(gold)}')


def collect():
    """Save a single edition per UTC day, even on a cached news refresh."""
    current = read(NEWS/'events.json')
    if current['day']['edition'].startswith('seed'):
        return
    history = read(NEWS/'editions.json')
    key = date.fromisoformat(current['day']['iso']).isoformat()
    history[key] = current
    save(NEWS/'editions.json',{d:history[d] for d in sorted(history)[-31:]})


def globes():
    history = read(NEWS/'editions.json')
    daily = read(NEWS/'events.json')
    day = daily['day']['iso']
    links = {k:'/news/'+k.replace('_','-')+'/' for k in REGIONS
             if any(e.get('continent')==k for e in daily['events'])}
    dates = sorted((d for d in history if d<day),reverse=True)[:30]
    def date_label(d):
        return date.fromisoformat(d).strftime('%d %b %Y')
    nav = '<nav class="globe-links" aria-label="Regional editions">'+''.join(
        f'<a href="{links[k]}">{v}</a>' for k,v in REGIONS.items() if k in links)+'<a href="/archive/">Archive</a><a href="/about/">About &amp; sources</a></nav>'
    editions = list(countries(daily, history))
    if editions:
        nav += '<details class="country-links"><summary>News by country</summary><nav class="globe-links" aria-label="Country editions">'+''.join(
            f'<a href="/news/{slug}/">{name}</a>' for name, slug, _ in editions)+'</nav></details>'
    picker = '<label class="edition-menu"><select aria-label="News edition" onchange="location.href=this.value"><option value="/">Latest</option>'+''.join(
        f'<option value="/archive/{d}/">{date_label(d)}</option>' for d in dates)+'<option value="/archive/">Archive…</option></select></label>'
    base = SITE/'index.html'
    insert(base,'regions',nav)
    insert(base,'dates',picker)
    html = base.read_text()
    # Absolute resource paths keep globe images, D3 and deep links on the correct page.
    html = re.sub(r'((?:src|href)=")(?!https?:|/|#)(?:\./)?',r'\1/',html)
    region_urls=[]
    def page(url, data, title, heading, description, attrs):
        dest = SITE/url.strip('/')
        dest.mkdir(parents=True,exist_ok=True)
        content = re.sub(r'<title>.*?</title>',f'<title>{title} | Paper Planet</title>',html)
        content = re.sub(r'<h1>.*?</h1>',f'<h1>{heading}</h1>',content)
        content = re.sub(r'(<meta (?:name|property)="(?:description|og:description)" content=")[^"]*',lambda m:m[1]+description,content)
        content = re.sub(r'(<meta property="og:title" content=")[^"]*',lambda m:m[1]+title,content)
        content = content.replace('href="'+ORIGIN+'/"','href="'+ORIGIN+url+'"').replace('content="'+ORIGIN+'/"','content="'+ORIGIN+url+'"')
        content = content.replace('<body>',f'<body {attrs}>').replace('<option value="'+url+'">','<option selected value="'+url+'">')
        content = re.sub(r'<script type="application/ld\+json">.*?</script>','',content,flags=re.S)
        target = dest/'index.html'
        target.write_text(content)
        insert(target,'edition',edition(data))
        return target
    for name, slug, data in editions:
        url = '/news/'+slug+'/'
        region_urls.append(url)
        events = data['events']
        start, end = [date_label(e['editionDate']) for e in (events[-1], events[0])]
        sources = len({e['source'] for e in events if e.get('source')})
        counts = f'{len(events)} headlines · {sources} '+('source' if sources == 1 else 'sources')
        title = f'{name} news map – Recent headlines by location'
        target = page(url, data, title, f'{name} <em>news</em>',
                      f'Explore {len(events)} recent headlines on an interactive map of {name} news. Browse by edition date and read the original coverage.',
                      f'data-country="{slug}"')
        content = target.read_text()
        intro = (f'<p class="country-period">{counts} · <span>{start} – {end}</span></p>')
        content = content.replace('</h1>', '</h1>'+intro, 1)
        content = content.replace('<option value="/">Latest</option>', '<option selected value="'+url+'">Recent</option><option value="/">World today</option>')
        payload = json.dumps(data,ensure_ascii=False,allow_nan=False,separators=(',',':')).replace('<',r'\u003c')
        content = content.replace('</body>',f'<script id="country-data" type="application/json">{payload}</script></body>')
        target.write_text(content)
        print('Country edition',url,counts,start,end)
    for k,name in REGIONS.items():
        items=[e for e in daily['events'] if e.get('continent')==k]
        if not items:
            continue
        region_urls.append(links[k])
        page(links[k],{**daily,'events':items},f'{name} news today on an interactive map',f'{name} <em>news</em>',
             f'Explore the latest headlines from {name} on a rotating globe. Select a story to read the original reporting.',f'data-region="{k}"')
    for d in dates:
        save(NEWS/(d+'.json'),history[d])
        page('/archive/'+d+'/',history[d],'World news on '+date_label(d),date_label(d),
             'Replay the world news map from '+date_label(d)+' and explore the original sources.',f'data-edition="{d}"')
    nav = nav.replace('class="globe-links"','style="display:flex;flex-wrap:wrap;gap:12px"')
    archive = '<h1>World news <em>archive</em></h1><p>Revisit the last available edition for each UTC day on the globe. This rolling collection keeps up to 30 past days. Story links lead to the original publishers.</p>'
    for d in [day]+dates:
        data = daily if d==day else history[d]
        url = '/' if d==day else f'/archive/{d}/'
        title = h(data['events'][0]['title'])
        archive += f'<section class="card"><a href="{url}"><h2>{date_label(d)} · {"Latest" if d==day else h(data["day"]["updated"])}</h2></a><p>{title}</p></section>'
    info_page('archive','World news archive','Replay past news editions on an interactive globe.',archive+nav)
    return region_urls


def info_page(slug,title,desc,content):
    base=(SITE/'markets/methodology/index.html').read_text().replace('../../','/').replace('../style.css','/markets/style.css').replace('href="../"','href="/markets/"')
    base=re.sub(r'<title>.*?</title>',f'<title>{title} | Paper Planet</title>',base)
    base=re.sub(r'<meta name="description".*?>',f'<meta name="description" content="{desc}">',base)
    base=base.replace('/markets/methodology/','/'+slug+'/')
    base=base.replace('<title>About Paper Planet | Paper Planet</title>', '<title>About Paper Planet</title>')
    base=base.split('<h1>')[0]+content+'</main></body></html>'
    path=SITE/slug
    path.mkdir(exist_ok=True)
    (path/'index.html').write_text(base)


def publish_fonts():
    """Compress the bundled faces without dropping glyphs or weights."""
    from fontTools.ttLib import TTFont
    css = (SITE/'fonts.css').read_text()
    for path in sorted((SITE/'fonts').glob('face-*.ttf')):
        target = path.with_suffix('.woff2')
        with TTFont(path, recalcTimestamp=False) as font:
            font.flavor = 'woff2'
            font.save(target)
        source = f"url(fonts/{path.name}) format('truetype')"
        css = css.replace(source, f"url(fonts/{target.name}) format('woff2'), "+source)
    (SITE/'webfonts.css').write_text(css)


def version_assets():
    # Update templates and generated editions, including dated globe replays.
    paths = ['webfonts.css','atlas.js','atlas.css','markets/app.js',
             'markets/style.css','section-nav.css']
    versions = {Path(name).name:asset_version(name) for name in paths}
    for page in SITE.rglob('index.html'):
        html = page.read_text()
        html = re.sub(r'(?<=[/"])fonts\.css(?=")', 'webfonts.css', html)
        for name, version in versions.items():
            html = re.sub(r'(?<=[/"])'+re.escape(name)+r'(?:\?v=[a-f0-9]+)?(?=")',
                          f'{name}?v={version}',html)
        page.write_text(html)


def publish():
    insert(SITE/'index.html', 'toolbar', section_nav('/'))
    insert(SITE/'markets/index.html', 'toolbar', section_nav('/markets/'))
    insert(SITE/'markets/methodology/index.html', 'toolbar', simple_header())
    charts()
    regions = globes()
    info_page('about','About Paper Planet','Who makes Paper Planet, how we select stories and where the market data comes from.',"""
    <h1>About Paper Planet</h1><p>Created by <a href="https://x.com/Siyi_Chen1">Siyi Chen</a>, Paper Planet puts the day’s news and market movements on two interactive maps.</p>
    <section class="card"><h2>Where did the news happen?</h2><p>The <a href="/">world globe</a> draws from the <a href="https://www.gdeltproject.org/">GDELT Project</a>. Every three hours an automated process groups related coverage, balances regions and links to publishers. Headlines and summaries come from those publishers. Locations and tone are assigned by rules and can be wrong. During a failed refresh the previous edition stays up.</p><a href="/archive/">Replay a past edition</a></section>
    <section class="card"><h2>How did markets move?</h2><p>The <a href="/markets/">flow map</a> matches daily changes in estimated value. Its arrows do not trace trades. The <a href="/markets/global-m2/">monthly M2 tracker</a> uses published money stocks. The <a href="/markets/gold-etf-flows/">gold ETF chart</a> tracks reported flows.</p><a href="/markets/methodology/">Data sources and methods</a></section>
    <section class="card"><h2>Corrections</h2><p>Please include the date, page and original source when you <a href="https://github.com/siyi1875/paper-planet/issues/new">report an error</a>. Issues are public.</p></section>""")
    urls=['/','/markets/','/markets/methodology/','/about/','/archive/',*regions]+['/markets/'+k+'/' for k in (*NAMES,*PAGES.values())]
    publish_fonts()
    version_assets()
    (SITE/'sitemap.xml').write_text('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+
        ''.join(f'  <url><loc>{ORIGIN+url}</loc></url>\n' for url in urls)+'</urlset>\n')


if __name__ == '__main__':
    import sys
    collect()
    if '--collect' not in sys.argv:
        publish()
