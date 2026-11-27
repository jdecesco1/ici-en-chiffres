"""Prepare commune-level 2023 INSEE data from the comparator and two census ZIP archives."""

import argparse
from bisect import bisect_left
from collections import defaultdict
import csv
from decimal import Decimal, ROUND_HALF_UP
import json
from pathlib import Path
import re
from statistics import median
from zipfile import ZipFile
from io import TextIOWrapper

YEAR = '2023'
EARLIER = '2017'
COLUMNS = ('population', 'households', 'dwellings', 'growth', 'income', 'poverty', 'unemployment', 'populationRank')
COUNT_METRICS = ('population', 'households', 'dwellings')
MEASURES = {
    ('DS_RP_SERIE_HISTORIQUE', 'POP'): 'population',
    ('DS_RP_LOGEMENT_PRINC', 'DWELLINGS'): 'dwellings',
    ('DS_FILOSOFI_CC', 'MED_SL'): 'income',
    ('DS_FILOSOFI_CC', 'PR_MD60'): 'poverty',
}
COMMUNE = re.compile(r'(?:\d{5}|2[AB]\d{3})')


def records(path, filename, contains=''):
    with ZipFile(path) as archive, archive.open(filename) as data, TextIOWrapper(data, encoding='utf-8-sig') as source:
        columns = next(csv.reader([next(source)], delimiter=';'))
        yield from csv.DictReader((line for line in source if contains in line), fieldnames=columns, delimiter=';')


def rounded(value, digits=0):
    result = Decimal(str(value)).quantize(Decimal(10) ** -digits, rounding=ROUND_HALF_UP)
    return float(result) if digits else int(result)


def target(row):
    return (row['GEO_OBJECT'] == 'COM' and COMMUNE.fullmatch(row['GEO'])
            or row['GEO_OBJECT'] == 'FRANCE' and row['GEO'] in ('F', 'FM'))


def write(folder, name, data):
    (folder / name).write_text(json.dumps(data, separators=(',', ':'), allow_nan=False) + '\n', encoding='utf-8')


def build(comparator, households, employment, output):
    values = defaultdict(dict)
    for row in records(comparator, 'comparateur.csv'):
        key = MEASURES.get((row['DS'], row['TAB_MEASURE']))
        if not key or not target(row) or not row['OBS_VALUE'] or row['OBS_STATUS'] != 'A':
            continue
        if row['TIME_PERIOD'] == YEAR:
            values[row['GEO']][key] = rounded(row['OBS_VALUE'], 1 if key == 'poverty' else 0)
        elif row['TIME_PERIOD'] == EARLIER and key == 'population':
            values[row['GEO']]['earlier'] = int(row['OBS_VALUE'])

    for row in records(households, 'DS_RP_MENAGES_COMP_2023_data.csv',
                       f'"DWELLINGS";"DW_MAIN";"_T";"_T";"A";{YEAR};'):
        if target(row) and row['OBS_VALUE']:
            values[row['GEO']]['households'] = rounded(row['OBS_VALUE'])

    for row in records(employment, 'DS_RP_EMPLOI_LR_PRINC_2023_data.csv',
                       f'"Y15T64";"_T";"POP";"A";"A";{YEAR};'):
        if row['SEX'] == '_T' and row['EMPSTA_ENQ'] in ('1T2', '2') and target(row) and row['OBS_VALUE']:
            field = 'active' if row['EMPSTA_ENQ'] == '1T2' else 'unemployed'
            values[row['GEO']][field] = float(row['OBS_VALUE'])

    for row in values.values():
        if row.get('earlier') and row.get('population') is not None:
            years = int(YEAR) - int(EARLIER)
            row['growth'] = rounded(((row['population'] / row['earlier']) ** (1 / years) - 1) * 100, 1)
        if row.get('active') and row.get('unemployed') is not None:
            row['unemployment'] = rounded(row['unemployed'] / row['active'] * 100, 1)

    communes = {code: values[code] for code in sorted(values) if COMMUNE.fullmatch(code)}
    distributions = {key: sorted(row[key] for row in communes.values() if key in row) for key in COUNT_METRICS}
    population = distributions['population']
    if min(map(len, distributions.values())) < 30000 or sum('unemployment' in row for row in communes.values()) < 30000:
        raise ValueError('Couverture communale incomplète. Vérifiez les fichiers du recensement 2023.')

    by_department = defaultdict(dict)
    for code, row in communes.items():
        if 'population' in row:
            row['populationRank'] = rounded(bisect_left(population, row['population']) / (len(population) - 1) * 100, 1)
        department = code[:3] if code.startswith(('97', '98')) else code[:2]
        by_department[department][code] = [row.get(key) for key in COLUMNS]

    references = {key: values[zone][key] for key, zone in
                  (('growth', 'F'), ('unemployment', 'F'), ('income', 'FM'), ('poverty', 'FM'))}
    output.mkdir(parents=True, exist_ok=True)
    for department, rows in by_department.items():
        write(output, department + '.json', rows)
    write(output, 'index.json', {
        'year': int(YEAR), 'columns': COLUMNS, 'departments': sorted(by_department),
        'medians': {key: median(series) for key, series in distributions.items()},
        'references': references,
    })
    print(f'Prepared data for {len(communes):,} communes in {len(by_department)} departments.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('comparator', type=Path)
    parser.add_argument('households', type=Path)
    parser.add_argument('employment', type=Path)
    parser.add_argument('--output', type=Path, default=Path(__file__).resolve().parents[1] / 'dist' / 'insee-data')
    args = parser.parse_args()
    build(args.comparator, args.households, args.employment, args.output)
