"""Render dated HTML from the same files used by the interactive views."""
import json
from html import escape
from pathlib import Path
from urllib.parse import urlsplit

SITE = Path(__file__).resolve().parents[1] / "site"


def insert(page, name, content):
    start, end = f"<!-- {name}:start -->", f"<!-- {name}:end -->"
    html = page.read_text(encoding="utf-8")
    if html.count(start) != 1 or html.count(end) != 1:
        raise ValueError(f"Missing or duplicate {name} markers in {page}")
    left, _, tail = html.partition(start)
    _, marker, right = tail.partition(end)
    if not marker:
        raise ValueError(f"Reversed {name} markers in {page}")
    page.write_text(left + start + content + end + right, encoding="utf-8")


def edition(data):
    day = data["day"]
    if day["edition"].startswith("seed"):
        return ""
    items = []
    for event in data["events"]:
        url = event.get("url", "")
        try:
            parsed = urlsplit(url)
            if parsed.scheme not in ("https", "http") or not parsed.hostname:
                continue
        except ValueError:
            continue
        place = escape(event.get("country") or event.get("place") or "World")
        if event.get('editionDate'):
            place = escape(event['editionDate'])+' · '+escape(event['place'])
        title = escape(event["title"])
        source = escape(event.get("source") or parsed.hostname)
        items.append(f'<li>{place} · <a href="{escape(url)}">{title}</a> ({source})</li>')
    stamp = escape(day["iso"] + " · " + day["updated"])
    heading = 'Recent headlines by edition date' if data['day']['edition'].startswith('country-') else 'World headlines'
    return f'<section class="atlas-guide"><h2>{heading}</h2><p>{stamp}</p><ol>{"".join(items)}</ol></section>' if items else ""


def moves(data):
    start, end = data["dates"][-2:]
    changes = []
    for pool in data["pools"]:
        before, after = pool["sizes"][-2:]
        changes.append(((after / before - 1) * 100, pool["name"]))
    largest = sorted(changes, key=lambda pair: abs(pair[0]), reverse=True)[:3]
    summary = ", ".join(f"{name} {pct:+.2f}%" for pct, name in largest if abs(pct) >= .005)
    return escape(f"{start} to {end} · Estimated USD value changes · " +
                  (summary or "All changes below 0.005% in magnitude"))


if __name__ == "__main__":
    insert(SITE / "index.html", "edition", edition(json.loads((SITE / "data/events.json").read_bytes())))
    snapshot = moves(json.loads((SITE / "markets/data/snapshot.json").read_bytes()))
    insert(SITE / "markets/index.html", "moves", snapshot)
    insert(SITE / "markets/index.html", "latest", snapshot)
