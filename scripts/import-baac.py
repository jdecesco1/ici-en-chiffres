"""Build local map tiles and departmental counts from ONISR's annual CSV files."""
import csv
from collections import Counter, defaultdict
from datetime import date
import json
import math
from pathlib import Path
import sys

source = Path(sys.argv[1])
output = Path(__file__).resolve().parents[1] / 'dist' / 'baac'
output.mkdir(parents=True, exist_ok=True)
years = range(2021, 2026)

def rows(name):
    with (source / f'{name}.csv').open(encoding='utf-8-sig', newline='') as stream:
        yield from csv.DictReader(stream, delimiter=';')

fatal = {row['Num_Acc'] for row in rows('usagers-2025') if row['grav'].strip() == '2'}
totals = {}
grids = defaultdict(list)
for year in years:
    counts = Counter()
    for row in rows(f'caract-{year}'):
        department = row['dep'].strip().zfill(2)
        counts[department] += 1
        if year != 2025:
            continue
        try:
            lat = float(row['lat'].replace(',', '.'))
            lon = float(row['long'].replace(',', '.'))
            day = date(year, int(row['mois']), int(row['jour']))
        except (AttributeError, ValueError):
            continue
        if not (-85 < lat < 85 and -180 <= lon < 180) or lat == 0:
            continue
        cell = f'{math.floor(lat)}_{math.floor(lon)}'
        grids[cell].append([round(lat, 5), round(lon, 5), day.isoformat()[5:],
                            int(row['Num_Acc'] in fatal), row['adr'].strip()[:90]])
    totals[year] = dict(counts)

for cell, entries in grids.items():
    (output / f'{cell}.json').write_text(json.dumps(entries, ensure_ascii=False, separators=(',', ':')))
(output / 'index.json').write_text(json.dumps({'year': 2025, 'cells': sorted(grids), 'totals': totals}, separators=(',', ':')))
print(f'{len(grids)} cells, {sum(map(len, grids.values()))} geolocated accidents, {sum(map(sum, [totals[2025].values()]))} total in 2025')
