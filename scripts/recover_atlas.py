"""Cold-cache recovery for generated data on the existing Pages origin."""
import os
from urllib.request import urlopen

from atlas_pages import NEWS, DATA, SITE, save
import json

if os.environ.get("PAGES_URL","").rstrip("/") == "https://paperplanet.app":
    for file in [NEWS/'editions.json',DATA/'history.json',DATA/'gold.json']:
        if file.exists():
            continue
        try:
            with urlopen("https://paperplanet.app/"+str(file.relative_to(SITE)),timeout=10) as r:
                content=json.load(r)
            if isinstance(content,dict):
                save(file,content)
        except Exception as exc:
            print(f'::notice::No published {file.name} available for recovery ({exc})')
