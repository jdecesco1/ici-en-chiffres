"""Restore the last published pollen and respiratory data for an hourly road refresh."""
from io import BytesIO
import json
import os
from pathlib import Path
import re
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from zipfile import ZipFile

root = Path(__file__).resolve().parents[1]
target = root / '.cloudflare-data'
site = os.environ.get('CLOUDFLARE_SITE_URL', '').rstrip('/')
url = urlsplit(site)
if url.scheme != 'https' or not url.hostname or url.path or url.query or url.fragment or url.username:
    raise SystemExit('Set CLOUDFLARE_SITE_URL to the public HTTPS origin. Run a full refresh first.')

request = Request(site + '/data/v1/daily-refresh.zip', headers={
    'User-Agent': 'IciEnChiffresRefresh/1.0',
})
with urlopen(request, timeout=30) as response:
    data = response.read(16 * 1024 * 1024 + 1)
if len(data) > 16 * 1024 * 1024:
    raise SystemExit('The published daily archive exceeds 16 MiB.')

with ZipFile(BytesIO(data)) as archive:
    departments = json.loads(archive.read('pollen-index.json'))['departments']
    if not departments or not all(re.fullmatch(r'(?:\d{2}|2[AB])', code) for code in departments):
        raise SystemExit('Invalid department index in the published daily archive.')
    filenames = ['respiratory.json', 'pollen-index.json', *(f'pollen/{code}.json' for code in departments)]
    files = {}
    for filename in filenames:
        contents = archive.read(filename)
        json.loads(contents)
        files[filename] = contents

for filename, contents in files.items():
    output = target / filename
    output.parent.mkdir(parents=True, exist_ok=True)
    pending = output.with_suffix('.tmp')
    pending.write_bytes(contents)
    pending.replace(output)

print(f'Restored the latest daily snapshot for {len(departments)} pollen departments.')
