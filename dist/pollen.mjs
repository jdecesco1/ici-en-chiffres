import {snapshots} from './runtime.mjs';

const source = 'https://data.atmo-france.org/geoserver/ind_pol/ows';
const days = ['Aujourd’hui', 'Demain', 'Après-demain'];
const parisDate = new Intl.DateTimeFormat('fr-FR', {dateStyle: 'long', timeZone: 'Europe/Paris'});
const dayKey = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Paris'});
const species = {
  ambr: 'ambroisie', arm: 'armoise', aul: 'aulne', boul: 'bouleau',
  gram: 'graminées', oliv: 'olivier'
};

export function communeCode(value) {
  const code = String(value ?? '');
  if (!/^(?:\d{5}|2[AB]\d{3})$/.test(code)) return '';
  if (code >= '75101' && code <= '75120') return '75056';
  if (code >= '69381' && code <= '69389') return '69123';
  if (code >= '13201' && code <= '13216') return '13055';
  return code;
}

export async function fetchForecast(code, signal, now = new Date()) {
  const today = dayKey.format(now);
  const noon = Date.parse(today + 'T12:00:00Z');
  const dates = days.map((_, index) => new Date(noon + index * 86400000));
  const commune = communeCode(code);
  if (!commune) throw new Error('Commune indisponible');
  const forecast = snapshots
    ? await loadPollenSnapshot(commune, signal)
    : await fetchAtmo(commune, today, signal);
  return dates.map((date, index) => ({
    date, day: days[index], row: forecast?.days[dayKey.format(date)], name: forecast?.name
  }));
}

async function loadPollenSnapshot(commune, signal) {
  const response = await fetch(snapshots + 'pollen/' + commune.slice(0, 2) + '.json',
    {signal: AbortSignal.any([signal, AbortSignal.timeout(15000)])});
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json())[commune];
}

async function fetchAtmo(commune, today, signal) {
  const url = new URL(source);
  url.search = new URLSearchParams({
    service: 'WFS', version: '2.0.0', request: 'GetFeature', typeNames: 'ind_pol:ind_pol',
    outputFormat: 'application/json', count: 12, sortBy: 'date_ech A,date_dif D',
    CQL_FILTER: `code_zone='${commune}' AND type_zone='commune' AND date_ech >= '${today}'`
  });
  const response = await fetch(url, {signal: AbortSignal.any([signal, AbortSignal.timeout(15000)])});
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const {features} = await response.json();
  const rows = {};
  for (const {properties: row} of features) {
    const dominant = Object.entries(species).filter(([key]) =>
      row['code_' + key] === row.code_qual && (row.code_qual > 1 || row['conc_' + key] > 0)
    ).map(([, label]) => label);
    rows[row.date_ech] ??= {level: row.code_qual, label: row.lib_qual, dominant};
  }
  return {name: features[0]?.properties.lib_zone, days: rows};
}

function text(tag, value, className) {
  const node = document.createElement(tag);
  node.textContent = value;
  if (className) node.className = className;
  return node;
}

export function initPollen() {
  const status = document.getElementById('pollen-status');
  const cards = document.getElementById('pollen-days');

  let request;
  return async ({code, name}) => {
    request?.abort();
    request = new AbortController();
    const {signal} = request;
    cards.replaceChildren();
    status.textContent = 'Chargement des prévisions…';
    if (!communeCode(code)) {
      status.textContent = 'Commune non déterminée. Recherchez une adresse ou une commune.';
      return;
    }
    if (/^9[78]/.test(code)) {
      status.textContent = 'Les prévisions Atmo France couvrent la France métropolitaine, Corse comprise.';
      return;
    }
    try {
      const forecast = await fetchForecast(code, signal);
      if (signal.aborted) return;
      status.textContent = forecast[0]?.name || name || 'Commune sélectionnée';
      for (const {date, day, row} of forecast) {
        const card = text('article', '', 'pollen-day');
        const dateNode = text('time', parisDate.format(date));
        dateNode.dateTime = dayKey.format(date);
        card.append(text('h3', day), dateNode);
        const level = row && row.level >= 1 && row.level <= 6;
        card.append(text('p', level ? row.label : 'Non communiqué', 'pollen-level'));
        if (level && row.dominant.length) card.append(text('p', `Pollens dominants · ${row.dominant.join(', ')}`));
        cards.append(card);
      }
    } catch {
      if (!signal.aborted) status.textContent = 'Prévisions polliniques temporairement indisponibles.';
    }
  };
}
