"""Run after building the site. Prevent missing pages or mismatched data from going live."""
import csv
from statistics import correlation
import json
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import urlsplit, urljoin

from bs4 import BeautifulSoup

site = Path(__file__).resolve().parents[1] / "site"
urls = [x.text for x in ET.parse(site/"sitemap.xml").findall(".//{*}loc")]
assert len(urls) == len(set(urls))
sections = ['/', '/markets/', '/markets/global-m2/', '/markets/m2-vs-bitcoin/', '/markets/gold-etf-flows/']
economies = ['us-m2','euro-area-m2','china-m2','japan-m2']
charts = {}
for url in urls:
    path = site / urlsplit(url).path.strip("/")
    doc = BeautifulSoup((path/"index.html").read_text(), "html.parser")
    assert doc.title and len(doc.find_all("h1"))==1, url
    assert doc.select_one('link[rel=canonical]')['href']==url, url
    tabs = doc.select('header.masthead .section-nav a')
    assert [a['href'] for a in tabs] == sections, url
    if urlsplit(url).path in sections:
        assert [a['href'] for a in tabs if a.get('aria-current')=='page'] == [urlsplit(url).path], url
    assert not doc.select('.chart-nav'), url
    for elem in doc.select('a[href],script[src],link[href],img[src]'):
        address=urlsplit(urljoin(url,elem.get('href') or elem.get('src')))
        if address.netloc=='paperplanet.app':
            target=site/address.path.lstrip('/')
            if target.is_dir():
                target=target/'index.html'
            assert target.is_file(), (url, address.path)
    if doc.body.get('data-country'):
        stories = json.loads(doc.select_one('#country-data').string)['events']
        assert 3 <= len(stories) <= 30
        assert len({e['id'] for e in stories}) == len(stories)
        assert len({e['editionDate'] for e in stories}) > 1
        assert len(doc.select('#story-list li a')) == len(stories)
        assert doc.body['data-country'] == path.name
    if doc.select_one('#series'):
        data=json.loads(doc.select_one('#series').string)
        charts[path.name] = data
        schema = json.loads(doc.select_one('script[type="application/ld+json"]').string)
        assert schema['@type']=='Dataset' and schema['url']==url
        assert schema['distribution']['contentUrl']==url+path.name+'.csv'
        assert schema['temporalCoverage']==data[0][0]+'/'+data[-1][0]
        assert doc.select_one('article h2') and doc.select_one('a[download]')
        with (path/(path.name+'.csv')).open() as f:
            table=list(csv.reader(f))[1:]
        assert len(data)==len(table)==len(doc.select('tbody tr'))
        assert [list(map(str,r)) for r in data]==table
        if path.name=='global-m2':
            assert all(abs(sum(row[2:])-row[1])<.000004 for row in data)
        if path.name in ('global-m2','m2-vs-bitcoin'):
            panel = doc.select_one('.research')
            assert panel and panel.select_one('a[download][href="analysis.csv"]')
            with (path/'analysis.csv').open() as f:
                calc = list(csv.reader(f))[1:]
            assert calc and calc[-1][0] == data[-1][0]
            if path.name == 'global-m2':
                for _, net, local, fx, *parts in calc:
                    assert abs(float(net)-float(local)-float(fx)) < .002
                    assert abs(float(net)-sum(map(float, parts))) < .01
            else:
                rates = [(float(r[1]),float(r[2])) for r in calc]
                same = sum(x*y > 0 for x,y in rates)
                assert f'{same} of {len(calc)} months' in panel.get_text()
                for term in panel.select('dt'):
                    window = len(rates) if term.text=='Full period' else int(term.text.split()[0])
                    xs, ys = zip(*rates[-window:])
                    expected = f'{correlation(xs,ys):+.2f}' if min(xs)!=max(xs) and min(ys)!=max(ys) else 'N/A'
                    assert term.find_next_sibling('dd').text == expected
            print('Research:', panel.select_one('.study').get_text(' ',strip=True))
        print(path.name, len(data),data[-1])
history = json.loads((site/'markets/data/history.json').read_text())
for i,(slug,key) in enumerate(zip(economies,['us','eu','cn','jp'])):
    assert len(charts[slug]) == len(charts['global-m2'])
    for row,global_row in zip(charts[slug],charts['global-m2']):
        month,local,share,*usd = row
        assert month==global_row[0] and local==history[key][month]
        assert abs(share-100*global_row[i+2]/global_row[1])<.00001
        if i:
            assert usd==[global_row[i+2]]
print('Verified',len(urls),'canonical pages, local links, data tables and CSV files')
