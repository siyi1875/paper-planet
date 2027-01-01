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
