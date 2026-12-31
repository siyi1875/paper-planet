"""Smoke tests for generated pages on GitHub's Ubuntu runner with preinstalled Chrome."""
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
from playwright.sync_api import sync_playwright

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
        for route in ('/','/news/europe/','/archive/2026-11-03/','/markets/','/markets/global-m2/','/markets/m2-vs-bitcoin/','/markets/gold-etf-flows/'):
            page.goto(origin+route)
            if route.startswith('/markets/') and route!='/markets/':
                page.locator('#range button').first.click()
                page.locator('#month').press('Home')
                assert page.locator('#reading').inner_text()
                page.locator('#play').click()
                page.locator('#latest').click()
                page.locator('summary').click()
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
        page.close()
    browser.close()
server.shutdown()
