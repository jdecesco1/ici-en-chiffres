"""Fetch open data for the static Cloudflare deployment."""
import argparse
import concurrent.futures
import json
from datetime import datetime
from pathlib import Path
import time
from urllib.parse import urlencode
from urllib.request import urlopen
from xml.etree import ElementTree
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1] / '.cloudflare-data'
HEALTH = {
    'flu': ('grippe-passages-urgences-et-actes-sos-medecin_reg', 'taux_passages_grippe_sau', 'Tous âges'),
    'bronchiolitis': ('bronchiolite-passages-aux-urgences-et-actes-sos-medecins-region', 'taux_passages_bronchio_sau', '0 an'),
    'covid': ('covid-19-passages-aux-urgences-et-actes-sos-medecins-region', 'taux_passages_covid_sau', 'Tous âges'),
}
SPECIES = {
    'ambr': 'ambroisie', 'arm': 'armoise', 'aul': 'aulne',
    'boul': 'bouleau', 'gram': 'graminées', 'oliv': 'olivier',
}
ATMO = 'https://data.atmo-france.org/geoserver/ind_pol/ows'
BISON = 'https://tipi.bison-fute.gouv.fr/bison-fute-ouvert/publicationsDIR/Evenementiel-DIR/grt/RRN/content.xml'


def get(url, params=None):
    if params:
        url += '?' + urlencode(params)
    for attempt in range(3):
        try:
            with urlopen(url, timeout=30) as response:
                return response.read()
        except OSError:
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def write(path, payload):
    path = ROOT / path
    path.parent.mkdir(parents=True, exist_ok=True)
    pending = path.with_suffix('.tmp')
    pending.write_text(json.dumps(payload, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    pending.replace(path)


def health():
    readings = {}
    for key, (dataset, field, age) in HEALTH.items():
        endpoint = f'https://odisse.santepubliquefrance.fr/api/explore/v2.1/catalog/datasets/{dataset}/records'
        rows = json.loads(get(endpoint, {
            'select': f'region,date_complet,{field}',
            'where': f"sursaud_cl_age_gene = '{age}'",
            'order_by': 'date_complet desc, region asc', 'limit': 100,
        }))['results']
        if not rows:
            raise ValueError(f'Odissé returned no records for {key}')
        readings[key] = [{'region': row['region'], 'date': row['date_complet'],
                          'share': row[field] / 100000 if row[field] is not None else None}
                         for row in rows]
    write('respiratory.json', readings)


def pollen():
    today = datetime.now(ZoneInfo('Europe/Paris')).date().isoformat()
    fields = ['code_zone', 'lib_zone', 'date_ech', 'date_dif', 'code_qual', 'lib_qual']
    fields += [f'{kind}_{species}' for kind in ('code', 'conc') for species in SPECIES]
    params = {
        'service': 'WFS', 'version': '2.0.0', 'request': 'GetFeature', 'typeNames': 'ind_pol:ind_pol',
        'outputFormat': 'application/json', 'count': 10000, 'sortBy': 'code_zone A,date_ech A,date_dif D',
        'propertyName': ','.join(fields), 'CQL_FILTER': f"type_zone='commune' AND date_ech >= '{today}'",
    }
    groups = {}
    offset = 0
    while True:
        page = json.loads(get(ATMO, params | {'startIndex': offset}))
        rows = page['features']
        for feature in rows:
            row = feature['properties']
            code = row['code_zone']
            if not code or len(code) != 5:
                continue
            communes = groups.setdefault(code[:2], {})
            forecasts = communes.setdefault(code, {'name': row['lib_zone'], 'days': {}})['days']
            level = row['code_qual']
            dominant = [name for key, name in SPECIES.items()
                        if level in range(1, 7) and row[f'code_{key}'] == level
                        and (level > 1 or (row[f'conc_{key}'] or 0) > 0)]
            forecasts.setdefault(row['date_ech'], {
                'level': level, 'label': row['lib_qual'], 'dominant': dominant,
            })
        offset += len(rows)
        if offset >= int(page['numberMatched']):
            break
        if not rows:
            raise ValueError('Atmo pagination ended early')
        time.sleep(0.25)
    if sum(map(len, groups.values())) < 30000:
        raise ValueError('Atmo snapshot coverage incomplete')
    for department, communes in groups.items():
        write(f'pollen/{department}.json', communes)
    write('pollen-index.json', {'date': today, 'departments': sorted(groups)})


def road():
    feed = ElementTree.fromstring(get(BISON))
    published = feed.findtext('.//{*}publicationTime')
    if not published:
        raise ValueError('Missing Bison Futé publication date')
    datetime.fromisoformat(published)
    events = {}
    for record in feed.findall('.//{*}situationRecord'):
        kind = record.get('{http://www.w3.org/2001/XMLSchema-instance}type', '')
        if kind.split(':')[-1] != 'Accident' or record.findtext('.//{*}validityStatus') == 'suspended':
            continue
        location = record.find('.//{*}groupOfLocations')
        if location is None:
            location = record
        try:
            lat = float(location.findtext('.//{*}latitude'))
            lon = float(location.findtext('.//{*}longitude'))
        except (TypeError, ValueError):
            continue
        if not (-85 <= lat <= 85 and -180 <= lon <= 180):
            continue
        start = record.findtext('.//{*}overallStartTime') or record.findtext('.//{*}situationRecordCreationTime')
        comment = record.find('.//{*}generalPublicComment')
        identifier = record.get('id') or f'{lat}/{lon}/{start}'
        version = int(record.get('version', '0'))
        if events.get(identifier, {}).get('version', -1) > version:
            continue
        events[identifier] = {
            'lat': lat, 'lon': lon, 'time': start, 'ends': record.findtext('.//{*}overallEndTime'),
            'road': location.findtext('.//{*}roadNumber'),
            'note': comment.findtext('.//{*}value') if comment is not None else None,
            'version': version,
        }
    write('road-accidents.json', {'published': published, 'points': list(events.values())})


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    jobs = {'health': health, 'pollen': pollen, 'road': road}
    parser.add_argument('sources', nargs='*', metavar='SOURCE', help='health, pollen, road (default: all)')
    selected = parser.parse_args().sources or list(jobs)
    if invalid := set(selected) - jobs.keys():
        parser.error(', '.join(sorted(invalid)) + ' is not a valid source')
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        for job, result in zip(selected, pool.map(lambda key: jobs[key](), selected)):
            print(f'Updated {job}', flush=True)
