"""Stage the web app and static data for Cloudflare Workers Static Assets."""
import json
from pathlib import Path
import re
import shutil
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

root = Path(__file__).resolve().parents[1]
source = root / 'dist'
data = root / '.cloudflare-data'
output = root / '.cloudflare-public'
for filename in ('respiratory.json', 'pollen-index.json', 'road-accidents.json'):
    if not (data / filename).is_file():
        raise SystemExit(f'Missing {filename}: run python3 scripts/refresh-snapshots.py first')
departments = json.loads((data / 'pollen-index.json').read_text(encoding='utf-8'))['departments']
if not departments or not all(re.fullmatch(r'(?:\d{2}|2[AB])', code) for code in departments):
    raise SystemExit('Invalid department index in the pollen snapshot.')
daily = ['respiratory.json', 'pollen-index.json', *(f'pollen/{code}.json' for code in departments)]
if output.exists():
    shutil.rmtree(output)
shutil.copytree(source, output, ignore=shutil.ignore_patterns('.openai', 'server'))
published = output / 'data' / 'v1'
for filename in [*daily, 'road-accidents.json']:
    destination = published / filename
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(data / filename, destination)
# The hourly job can reuse the daily data without contacting either upstream.
with ZipFile(published / 'daily-refresh.zip', 'w', compression=ZIP_DEFLATED) as archive:
    for filename in daily:
        archive.writestr(ZipInfo(filename), (published / filename).read_bytes(), compress_type=ZIP_DEFLATED)
(output / 'runtime.mjs').write_text("export const snapshots = './data/v1/';\n", encoding='utf-8')
(output / '_headers').write_text('/data/v1/*\n  Cache-Control: public, max-age=300\n', encoding='utf-8')
print(f'Prepared {output}')
