"""Compare cold loads on the local fixture, independent of CDN/network conditions."""
import statistics

def measure_mobile(browser, origin):
    # The local static server serves uncompressed files. These are lab metrics,
    # not field Web Vitals. Measure when the actual interactive content is ready.
    cases = {
        '/': '#world-map.textured-earth',
        '/markets/': '#seg button:not(:disabled)',
        '/markets/global-m2/': '#reading:not(:empty)',
    }
    for route, selector in cases.items():
        samples = []
        for _ in range(3):
            page = browser.new_page(viewport={'width':390,'height':844},is_mobile=True,
                                    device_scale_factor=2,has_touch=True)
            session = page.context.new_cdp_session(page)
            session.send('Network.enable')
            session.send('Network.emulateNetworkConditions', {
                'offline':False, 'latency':80, 'downloadThroughput':625000, 'uploadThroughput':125000})
            session.send('Emulation.setCPUThrottlingRate',{'rate':4})
            page.goto(origin+route,wait_until='domcontentloaded')
            page.wait_for_selector(selector,timeout=20000)
            ready = page.evaluate('performance.now()')
            page.evaluate('document.fonts.ready')
            page.wait_for_load_state('networkidle')
            payload,top = page.evaluate("""() => [
                performance.getEntriesByType('resource').reduce((sum, r)=>sum+r.encodedBodySize, 0),
                document.querySelector('.map-panel')?.getBoundingClientRect().top
            ]""")
            samples.append((round(ready),round(payload/1024),top))
            page.close()
        print('Phone audit',route,'ready ms, resource KiB, map top px',samples,
              'median ms',statistics.median(sample[0] for sample in samples),flush=True)


def check_touch(browser,origin):
    targets = {
        '/':'.view-switch button,#tour-toggle,.filters button',
        '/markets/':'#seg button,#motionToggle,.play,.day-controls button',
        '/markets/global-m2/':'#range button,#play,#month,#latest'
    }
    issues = []
    for width in (320,390):
        page = browser.new_page(viewport={'width':width,'height':740},is_mobile=True,
                                device_scale_factor=2,has_touch=True,reduced_motion='reduce')
        errors = []
        page.on('pageerror',lambda err: errors.append(str(err)))
        page.set_default_timeout(8000)
        for route,selector in targets.items():
            page.goto(origin+route)
            page.locator(selector).first.wait_for()
            if route=='/':
                page.locator('#world-map.textured-earth').wait_for()
                assert page.locator('.map-panel').bounding_box()['y'] < 240
                assert not page.evaluate("performance.getEntriesByType('resource').some(r=>r.name.endsWith('/world.json'))")
                page.locator('[data-view=map]').tap()
                assert page.locator('#flat-earth').is_visible()
                page.locator('[data-view=globe]').tap()
                assert page.locator('#earth-surface').is_visible()
            elif route=='/markets/':
                page.locator('#seg [data-win="5"]').tap()
                assert page.locator('#seg [data-win="5"]').get_attribute('aria-pressed')=='true'
            else:
                page.locator('#range button').first.tap()
                assert page.locator('#range button').first.get_attribute('aria-pressed')=='true'
            page.evaluate('document.fonts.ready')
            sizes=page.locator(selector).evaluate_all("""nodes => nodes.map(node=>
                [node.id || node.textContent.trim(),node.offsetWidth,node.offsetHeight,
                 Math.round(node.getBoundingClientRect().right)])""")
            print('Tap targets',width,route,sizes,flush=True)
            issues.extend((width,route,name,w,h,x) for name,w,h,x in sizes if w<44 or h<44 or x>width)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
            assert not errors, errors
        page.close()

    page=browser.new_page(viewport={'width':360,'height':800},has_touch=True,reduced_motion='reduce')
    page.add_init_script("""const original = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function(type,...args) {
          return type==='webgl' ? null : original.call(this,type,...args);
        }""")
    page.goto(origin+'/')
    page.locator('#world-map g path[d]').first.wait_for(state='attached',timeout=8000)
    assert page.locator('#map-loading').is_hidden()
    print('Vector globe fallback passed')
    assert not issues,issues
    page.close()
