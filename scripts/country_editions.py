"""Rolling country editions reuse the same publisher links as the daily globe."""
from datetime import date, timedelta
from hashlib import sha256

COUNTRIES = {
    'AU': ('Australia', 'australia'), 'CA': ('Canada', 'canada'),
    'CN': ('China', 'china'), 'FR': ('France', 'france'),
    'DE': ('Germany', 'germany'), 'IN': ('India', 'india'),
    'JP': ('Japan', 'japan'), 'UA': ('Ukraine', 'ukraine'),
    'GB': ('United Kingdom', 'uk'), 'US': ('United States', 'usa'),
}


def countries(daily, history):
    """Use one snapshot per UTC day. Dates refer to editions, not publication times."""
    today = daily['day']['iso']
    since = (date.fromisoformat(today) - timedelta(days=29)).isoformat()
    editions = {**history, today: daily}
    days = sorted((d for d in editions if since <= d <= today), reverse=True)
    for code, (name, slug) in COUNTRIES.items():
        stories, urls, titles = [], set(), set()
        for day in days:
            for item in editions[day]['events']:
                match = item['iso'] == code if item.get('iso') else item.get('country') == name
                if not match:
                    continue
                url = (item.get('url') or '').split('#')[0]
                title = ' '.join(item['title'].casefold().split())
                if not url.startswith(('https://','http://')) or url in urls or title in titles:
                    continue
                titles.add(title)
                urls.add(url)
                stories.append(dict(item, editionDate=day, id=sha256(url.encode()).hexdigest()[:16]))
        # Avoid publishing a near-empty copy of the current daily edition.
        stories = stories[:30]
        if len(stories) < 3 or stories[0]['editionDate'] == stories[-1]['editionDate']:
            continue
        yield name, slug, dict(day={**daily['day'], 'edition':'country-'+slug}, events=stories)
