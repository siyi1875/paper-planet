"""Complete-month observations for the charts, independent of the map's daily model."""
import csv
import io
import json
import math
import re
from calendar import monthrange
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from pathlib import Path

import requests
from bs4 import BeautifulSoup

from market_data import fred, yahoo
from refresh_markets import read_json, write_json

SITE = Path(__file__).resolve().parents[1] / 'site'
PATH = SITE / 'markets/data/history.json'
ECB = 'M.U2.Y.V.M20.X.1.U2.2300.Z01.E'
BOJ = 'MAM1NAM2M2MO'
CN = 'https://chinadata.live/data/china-m2-money-supply/'
START = '2021-01'
TODAY = datetime.now(timezone.utc).date()
LIMITS = {'us':(12,45), 'eu':(9,32), 'cn':(150,620), 'jp':(800,1900),
          'eur':(.6,1.8), 'cny':(4,10), 'jpy':(70,250), 'btc':(1000,2e6)}


def get(url, **params):
    r = requests.get(url, params=params, timeout=22)
    r.raise_for_status()
    return r


def euro():
    r = get('https://data-api.ecb.europa.eu/service/data/BSI/' + ECB,
            format='csvdata', startPeriod=START)
    return {row['TIME_PERIOD']: float(row['OBS_VALUE']) / 1e6
            for row in csv.DictReader(io.StringIO(r.content.decode('utf-8-sig'))) if row['OBS_VALUE']}


def japan():
    r = get('https://www.stat-search.boj.or.jp/api/v1/getDataCode',
            format='json', lang='en', db='MD02', code=BOJ, startDate='202101')
    values = r.json()['RESULTSET'][0]['VALUES']
    return {str(d)[:4]+'-'+str(d)[4:6]:float(v)/10000
            for d,v in zip(values['SURVEY_DATES'],values['VALUES']) if v is not None}


def china():
    # Monthly PBOC series in 100 million yuan. Never infer levels from YoY rates.
    out = {}
    try:
        page = BeautifulSoup(get(CN).text, 'html.parser')
        for tr in page.select('tr'):
            cells = [t.get_text(strip=True) for t in tr.select('td')]
            if len(cells)>=2 and re.fullmatch(r'20\d\d-\d\d', cells[0]):
                out[cells[0]] = float(cells[1].replace(',','')) / 10000
    except Exception as e:
        print('ChinaData:',e)
    try:
        r = get('https://datacenter-web.eastmoney.com/api/data/v1/get',
                reportName='RPT_ECONOMY_CURRENCY_SUPPLY', columns='ALL',
                sortColumns='REPORT_DATE',sortTypes=-1,pageSize=100,pageNumber=1,
                source='WEB',client='WEB')
        rows = r.json()['result']['data']
        print('Eastmoney fields',list(rows[0]))
        for row in rows:
            if row.get('BASIC_CURRENCY') is not None:
                out[row['REPORT_DATE'][:7]] = float(row['BASIC_CURRENCY']) / 10000
    except Exception as e:
        print('Eastmoney:',e)
    return out


def end_month(series):
    out = {}
    for stamp, value in sorted(series.items()):
        d = date.fromisoformat(stamp)
        if monthrange(d.year,d.month)[1] - d.day <= 6:
            out[stamp[:7]] = value
    return out


def quote(code, symbol):
    try:
        result = end_month(fred(code,START+'-01'))
        if len(result)>24:
            return result
    except Exception as e:
        print(code,e)
    return end_month(yahoo(symbol,'5y'))


SOURCES = {'us':lambda:{d[:7]:v/1000 for d,v in fred('M2SL',START+'-01').items()},
           'eu':euro,'cn':china,'jp':japan,'eur':lambda:quote('DEXUSEU','EURUSD=X'),
           'cny':lambda:quote('DEXCHUS','CNY=X'),'jpy':lambda:quote('DEXJPUS','JPY=X'),
           'btc':lambda:quote('CBBTCUSD','BTC-USD')}


def validated(key, values):
    lo,hi = LIMITS[key]
    result = {}
    for period,v in sorted(values.items()):
        if not START <= period < TODAY.strftime('%Y-%m'):
            continue
        date.fromisoformat(period+'-01')
        if not math.isfinite(v) or not lo<v<hi:
            raise ValueError(f'{period} value outside expected units for {key}')
        result[period]=round(v,7)
    if len(result)<6:
        raise ValueError(f'insufficient observations ({len(result)})')
    return result


def update():
    data = read_json(PATH)
    if data.get('checked') == TODAY.isoformat() and all(data.get(k) for k in SOURCES):
        return
    with ThreadPoolExecutor(max_workers=5) as pool:
        tasks = {k:pool.submit(f) for k,f in SOURCES.items()}
        for k,t in tasks.items():
            try:
                values = validated(k,t.result())
                data.setdefault(k,{}).update(values)
                print(k,len(values),min(values),max(values),values[max(values)])
            except Exception as exc:
                print(f'::warning::{k} retained prior observations. {exc}')
    data['checked']=TODAY.isoformat()
    write_json(PATH,data)


if __name__ == '__main__':
    update()
