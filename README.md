# Paper Planet — self-updating edition

A cartoon world map where each figure is a real news story standing where it happened.
This version **rebuilds itself every three hours with no language model and no human
in the loop**: a GitHub Actions job pulls the last three hours of the free, worldwide
[GDELT 2.0](https://www.gdeltproject.org/) events feed, picks ~30 widely covered stories
spread across every inhabited continent, reads each story's headline and summary from
the source page, and publishes the result to GitHub Pages.

What you get on each card: the headline, where it happened, the source's own summary,
how many outlets covered it, and a link to the full story. What you don't get, because no
model writes anything: the plain-English "why it matters" and jargon explainers of the
hand-written edition. Tone and figure are chosen by rules (see below), so they are rougher.

## Set it up (about five minutes, once)

1. Create a new GitHub repository (public is fine) and upload the contents of this folder
   to it — the `.github`, `scripts`, `site` and `tests` folders plus `requirements.txt`.
   Push to a branch called `main`.
2. In the repository go to **Settings → Pages** and under **Build and deployment** set
   **Source** to **GitHub Actions**. (Not "Deploy from a branch".)
3. Go to the **Actions** tab. If it asks you to enable workflows, click **I understand my
   workflows, go ahead and enable them**. Open **Refresh Paper Planet** and press
   **Run workflow** once. The first run takes 2–4 minutes; its log lists every story it picked.
4. The page is live at `https://<your-username>.github.io/<repo-name>/`. From now on it
   refreshes on its own at :17 past every third hour (UTC). Nothing else to do.

Until the first run finishes, the page shows the seed edition shipped in
`site/data/events.json` and says so in its date line.

> GitHub pauses scheduled workflows on repositories with no commits for 60 days. If that
> ever happens, any commit (or pressing *Run workflow*) wakes it up again.

## How the rules work

`scripts/build_events.py` is the whole pipeline; it is about 400 lines of ordinary Python.

| Step | What happens |
|---|---|
| Fetch | Downloads the 12 most recent 15-minute GDELT export files (≈3 hours, ~40 000 events). |
| Candidates | Keeps events with a real location and groups them by source article. Score = how many times and by how many outlets the article was mentioned. |
| Spread | Guarantees at least two stories from each of Africa, Asia, Europe, North America, South America and Oceania, caps any one country (3; the US 4), then fills by score. |
| Headlines | Fetches each candidate page and reads its `og:title` / `og:description`. Paywalled, bot-walled, non-English or junk titles are dropped. |
| Tone | *Urgent* needs words like killed, flood, outbreak in the headline or summary; GDELT's conflict coding can strengthen it but never decides it alone. *Good* needs a clear positive word in the headline (rescued, wins, breakthrough, benefits…), not a soft one (historic, opens). Everything else, including every politically contested story, is *neutral*. Up to 3 good stories are kept in each edition so the green filter isn't empty. |
| Place | GDELT geocodes the event it extracted, which can be a side detail. If the headline names a different country (or US state) and GDELT's own town isn't mentioned, the story moves to that country's capital (or the state's largest city). |
| Figure | Keyword rules on the headline, then the summary (flood → house in water, election → ballot box …), falling back to the event's CAMEO category. *Summit* is kept for real summits and talks. |
| Junk | Transcripts, live blogs, podcasts, quizzes and opinion pages are skipped. |
| Weight | Heavy (no bobbing) for deaths and disasters, light for good news, normal otherwise. |
| Safety | If fewer than 12 usable stories come back, the job fails and the previous edition stays online. |

Change the schedule in `.github/workflows/refresh.yml` (`cron`), the story count or window
with the `--count` / `--hours` flags there, and the keyword rules at the top of the script.

## Run it locally

```bash
pip install -r requirements.txt
python scripts/build_events.py --out site/data/events.json   # needs internet; ~1–3 min
python -m http.server -d site 8000                            # then open http://localhost:8000
python tests/test_offline.py                                  # no-network smoke test
```

## Data shape

`site/data/events.json` → `{ day: {iso, label, updated, edition}, meta: {…}, events: [ … ] }`.
Each event: `id, tone, icon, weight, title, place, country, flag, iso, lat, lon, what,
source, url, stats[], continent, score`. The page ignores fields it does not know, so the
older hand-written shape (`why`, `jargon`) still renders if you ever mix editions.

## Credits

Map, figures and interaction: the original Paper Planet page. News data: GDELT Project
(CC-BY-style terms, see gdeltproject.org). Headlines and summaries belong to their publishers
and link back to them.

## Interface

Paper Planet pairs a searchable edition with a rotatable globe. Select a headline
or map marker to read its summary and center its location. Switch to the flat map
to see every location. Tone, region, unread and text filters apply to both the map and list. Tap a
topic to favor it, drag the handle to blend topics, or drag labels to reorder them.
Opening a story keeps the reading order stable until the reader returns to the list.

The static frontend is `site/index.html`, `site/atlas.css`, and `site/atlas.js`.
D3, country geometry, the Earth texture, and fonts are bundled locally; D3 runs directly in the browser. The deployment step writes the additional HTML pages.
Globe navigation respects reduced motion. On small screens the globe sits between the lead
and the remaining stories. Selecting a story scrolls to its reading view.

Geography comes from Natural Earth via world-atlas. D3 and font licenses are
included in `site/vendor`, `site/fonts`, and `site/assets`.

The optional tour cycles through up to eight stories with 6.5 seconds per stop.
Map interaction, searching and reading a story stop the tour. Reduced motion
disables autoplay. The vector globe renders only when WebGL is unavailable.

The globe uses a small native WebGL renderer for texture and atmospheric lighting,
with the vector atlas as a fallback when WebGL is unavailable. The pale studio
composition and lighting references are documented in `DESIGN.md`.


## Markets

Market Currents is served at `markets/` alongside the World edition. GitHub Pages
serves the JSON snapshots and assets directly. The existing **Refresh Paper Planet**
workflow still checks GDELT every three hours. It checks market prices and publisher
releases about once a day, with an immediate check on a manual workflow run.

- **Asset moves** ranks all twelve pools by percentage or dollar change over the
  selected 1, 5 or 21 observations. Selecting a route opens a comparison. The
  comparison chart follows the map window, with a trailing month of context
  for the one-day view. A shared view includes
  both asset IDs, the map window and dates. Modeled routes describe repricing.
- **Market prices and macro series** use Yahoo Finance, FRED and CoinGecko inputs.
  The map recomputes valuations and implied routes from the published snapshot.
  Monthly source series and fixed market-size and money-stock assumptions are
  disclosed in Methodology. U.S. M2 is held flat after its last monthly observation.
  Missing crypto inputs prevent an incomplete refresh from replacing the snapshot.
- **Reports** keep the source's own dates. ICI fund-flow estimates are weekly,
  U.S. Treasury TIC securities purchases are monthly, and the World Gold Council
  panel uses its monthly gold ETF report. A blocked source or a changed release
  format keeps that source's last usable figures, with a status note in the UI.
- **Gold story** and its PNG are an archived October 2026 example. Its figures
  and link remain tied to that report as the Gold detail panel refreshes.

Refresh from a local checkout with `python scripts/refresh_markets.py --force`.
Use `--data-dir /tmp/paper-planet-market-preview` with a copy of the bundled JSON
files to try a refresh without changing the checked-in seed files.

## Charts, regional maps and the rolling archive

Run these steps from the repository root with Python 3.12 after installing the existing requirements and refreshing the JSON inputs above. Work in a disposable checkout. Rendering inserts the static HTML summaries into the templates in place. Serve the site at the domain root.

```sh
python scripts/history.py
python scripts/render_summaries.py
python scripts/atlas_pages.py
python tests/check_publication.py
python -m http.server --directory site 8000
```

The scheduled job also calls `python scripts/atlas_pages.py --collect` before refreshing news to preserve the previous UTC day's closing edition. It retains up to 30 prior days. Dated replays roll off, so only the permanent archive index and current regions go in the sitemap. Links in the on-page picker point to the dated replay. The optional browser tests in check-atlas.yml use disposable fixtures on the data-atlas branch.

The M2 charts intersect monthly observation periods for four economies and exchange rates. The comparison also requires a matching Bitcoin quote. Local stocks are in trillions. FRED publishes US M2 in billions, the ECB uses millions, and the China and Japan series use units of 100 million. Exchange rates come from the last reported observation in the final seven days of each month. The flow map remains a separate daily proxy model. The initial gold series uses the World Gold Council's monthly global commentary, January through November 2026. Subsequent releases come from the report refresh.

Failed sources keep cached observations. A cold build can recover the prior JSON from paperplanet.app. Publication checks run before the Pages upload. The last published edition stays online if the historical series cannot be built or the links or CSV checks fail.
