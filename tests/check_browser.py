"""Smoke tests for generated pages on GitHub's Ubuntu runner with preinstalled Chrome."""
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
from playwright.sync_api import sync_playwright
from check_country import country_fixture
from tempfile import TemporaryDirectory
from pathlib import Path
from mobile_audit import measure_mobile, check_touch

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args):
        pass

server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory='site'))
Thread(target=server.serve_forever,daemon=True).start()
origin='http://127.0.0.1:'+str(server.server_port)
with sync_playwright() as p:
    browser=p.chromium.launch(channel='chrome',args=['--enable-unsafe-swiftshader'])
    for w in (1360,390):
        page=browser.new_page(viewport={'width':w,'height':850},reduced_motion='reduce')
        errors=[]
        page.on('pageerror',lambda e: errors.append(str(e)))
        page.set_default_timeout(8000)
        for route in ('/','/news/europe/','/archive/2026-11-03/','/markets/','/markets/global-m2/','/markets/m2-vs-bitcoin/','/markets/gold-etf-flows/',
                      '/markets/us-m2/','/markets/euro-area-m2/','/markets/china-m2/','/markets/japan-m2/'):

            page.goto(origin+route)
            if route.startswith('/markets/') and route!='/markets/':
                page.locator('#range button').first.click()
                page.locator('#month').press('Home')
                assert page.locator('#reading').inner_text()
                if page.locator('body').get_attribute('data-unit'):
                    assert 'Share of total' in page.locator('#figures').inner_text()
                    assert page.locator('.economies a[aria-current]').get_attribute('href') == route
                page.locator('#play').click()
                page.locator('#latest').click()
                if route in ('/markets/global-m2/', '/markets/m2-vs-bitcoin/'):
                    panel = page.locator('.research')
                    assert panel.is_visible() and panel.locator('li').count() >= 4
                    panel.locator('summary').click()
                    assert panel.locator('a[download]').is_visible()
                    assert panel.evaluate('s => s.scrollWidth <= s.clientWidth + 1')
                page.locator('#observations summary').click()
                assert page.locator('tbody tr').count()>=10
            elif route=='/markets/':
                page.locator('#seg [data-win="5"]').click()
                page.locator('#levels button').first.click()
                assert page.locator('#poolCard').is_visible()
            else:
                page.locator('#map-pins button').first.wait_for(state='attached')
                if route.startswith('/news/'):
                    assert page.locator('#region').input_value()=='europe'
                page.locator('#lead button').click()
                assert page.locator('#story-view').is_visible()
            print(w,route,errors)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), route
            assert not errors,errors
        page.get_by_role('navigation',name='Sections').get_by_role('link',name='Global M2',exact=True).click()
        assert page.url == origin+'/markets/global-m2/'
        page.close()
    page=browser.new_page(reduced_motion='reduce')
    failures=[]
    for route in ('/','/markets/'):
        page.goto(origin+route)
        page.wait_for_selector('#map-pins button' if route=='/' else '#levels button',state='attached')
        page.evaluate('document.fonts.ready')
        for width in (320,360,375,390,411,430,470,471,560,561,700,810,990,991,1101,1241,1361,1440,1441):
            page.set_viewport_size({'width':width,'height':850})
            metrics=page.locator('header.masthead').evaluate('''header => ({
                compact: header.querySelector('.section-nav').innerText.includes('M2 vs BTC'),
                full: header.querySelector('.section-nav').innerText.includes('M2 vs Bitcoin'),
                height: header.offsetHeight,
                width: header.scrollWidth,
                links: [...header.querySelectorAll('.section-nav a')].filter(a =>
                    a.offsetWidth && a.getBoundingClientRect().right <= innerWidth).length
            })''')
            if (metrics['height']>95 or metrics['width']>width+1 or metrics['links']!=5
                    or metrics['compact'] != (width<=470) or metrics['full'] != (width>470)):
                failures.append((route,width,metrics))
    assert not failures, failures
    page.close()
    measure_mobile(browser, origin)
    check_touch(browser, origin)
    with TemporaryDirectory() as tmp:
        target = Path(tmp)/'site'
        country_fixture(target)
        local = ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(target)))
        Thread(target=local.serve_forever,daemon=True).start()
        root = 'http://127.0.0.1:'+str(local.server_port)
        for width in (320,390,1360):
            page=browser.new_page(viewport={'width':width,'height':844},reduced_motion='reduce')
            page.set_default_timeout(8000)
            page.goto(root+'/')
            page.locator('#region').select_option('/news/usa/')
            page.wait_for_url(root+'/news/usa/')
            page.locator('#lead button').wait_for()
            assert page.locator('#region').input_value()=='/news/usa/'
            assert page.locator('#map-pins button').count()==3
            assert page.locator('.story-link').count()==3
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
            page.locator('#lead button').click()
            assert '4 Nov 2026' in page.locator('#story-view .issue-date').inner_text()
            page.locator('.back-button').click()
            page.locator('#region').select_option('')
            page.wait_for_url(root+'/')
            page.close()
            print('Country globe passed at',width)
        local.shutdown()
    browser.close()
server.shutdown()
