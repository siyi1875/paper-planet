"""Build a small country timeline with repeats, stale and unrelated stories in a disposable site."""
import json
import shutil
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'scripts'))
import atlas_pages as atlas


def country_fixture(target):
    shutil.copytree(atlas.SITE, target)
    news = target/'data'
    today = atlas.read(news/'events.json')
    today['day'].update(iso='2026-11-04',edition='sample')
    for event in today['events']:
        event.update(iso='US',country='United States',continent='north_america',url='https://example.org/current',source='Example')
    first = today['events'][0]
    def edition(d):
        items = [first,dict(first, title='Same URL'),dict(first,url='https://example.org/similar'),
                 dict(first, iso='IN',country='India',title='Elsewhere',url='https://example.org/other'),
                 dict(first,title=d+' </script> & test',url='https://example.org/'+d)]
        return {'events':items,'day':dict(today['day'],iso=d)}
    days = {d:edition(d) for d in ['2026-11-03','2026-11-02','2026-09-01']}
    atlas.save(news/'events.json',today)
    atlas.save(news/'editions.json',days)
    with patch.object(atlas,'SITE',target), patch.object(atlas,'NEWS',news):
        assert '/news/usa/' in atlas.globes()
    page = (target/'news/usa/index.html').read_text()
    rows = json.loads(page.split('id="country-data" type="application/json">')[1].split('</script>')[0])['events']
    assert [r['editionDate'] for r in rows] == ['2026-11-04','2026-11-03','2026-11-02']
    assert all(r['iso']=='US' for r in rows)
    assert not (target/'news/india/index.html').exists()


if __name__=='__main__':
    with TemporaryDirectory() as temp:
        country_fixture(Path(temp)/'site')
