import {departmentCode} from './violences.mjs';

const base = './insee-data/';
const comparateur = 'https://www.insee.fr/fr/statistiques/1405599';
const integer = new Intl.NumberFormat('fr-FR', {maximumFractionDigits: 0});
const decimal = new Intl.NumberFormat('fr-FR', {maximumFractionDigits: 1});
const signed = new Intl.NumberFormat('fr-FR', {maximumFractionDigits: 1, signDisplay: 'exceptZero'});
const money = new Intl.NumberFormat('fr-FR', {style: 'currency', currency: 'EUR', maximumFractionDigits: 0});
const countMetrics = [
  ['population', 'Population municipale'],
  ['households', 'Ménages'],
  ['dwellings', 'Logements']
];
const comparisons = [
  {key: 'growth', label: 'Évolution de la population', detail: 'Taux annuel moyen · 2017–2023', scope: 'France hors Mayotte'},
  {key: 'unemployment', label: 'Taux de chômage', detail: '15–64 ans · au sens du recensement', scope: 'France hors Mayotte'},
  {key: 'income', label: 'Niveau de vie médian', detail: 'Par an et par unité de consommation', scope: 'France métropolitaine'},
  {key: 'poverty', label: 'Taux de pauvreté', detail: 'Seuil à 60 % du niveau de vie médian', scope: 'France métropolitaine'}
];

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function renderCount(key, label, value, median, rank) {
  const card = element('article', null, 'insee-count');
  card.append(element('h3', label), element('strong', value == null ? 'Non communiqué' : integer.format(value), 'health-value'));
  if (median != null) card.append(element('p', `Médiane des communes · ${decimal.format(median)}`, 'insee-meta'));
  if (key === 'population' && rank != null) {
    card.append(element('p', `Plus peuplée que ${decimal.format(rank)} % des autres communes couvertes`, 'insee-rank'));
  }
  return card;
}

function renderComparison(metric, name, value, reference) {
  const card = element('article', null, 'insee-comparison');
  card.append(element('h4', metric.label), element('p', metric.detail, 'insee-meta'));
  const pair = element('dl', null, 'insee-pair');
  const euros = metric.key === 'income';
  const format = euros ? money.format : amount => `${decimal.format(amount)} %`;
  const comparable = value != null && reference != null;
  const min = Math.min(0, value ?? 0, reference ?? 0);
  const range = Math.max(0, value ?? 0, reference ?? 0) - min || 1;
  for (const [label, number] of [[name, value], [metric.scope, reference]]) {
    const row = element('div');
    row.append(element('dt', label), element('dd', number == null ? 'Non communiqué' : format(number)));
    if (comparable) {
      const track = element('div', null, 'insee-bar');
      track.setAttribute('aria-hidden', 'true');
      const bar = element('span');
      bar.style.left = `${(Math.min(0, number) - min) / range * 100}%`;
      bar.style.width = `${Math.abs(number) / range * 100}%`;
      track.append(bar);
      row.append(track);
    }
    pair.append(row);
  }
  card.append(pair);
  if (comparable) {
    const delta = value - reference;
    const change = euros ? `${signed.format(delta)} €` : `${signed.format(delta)} ${Math.abs(delta) >= 2 ? 'points' : 'point'}`;
    card.append(element('p', `Écart · ${change}`, 'insee-difference'));
  }
  return card;
}

export function communeIdentity(commune) {
  const code = commune?.code;
  if (/^751(?:0[1-9]|1\d|20)$/.test(code)) return {code: '75056', name: 'Paris'};
  if (/^6938[1-9]$/.test(code)) return {code: '69123', name: 'Lyon'};
  if (/^132(?:0[1-9]|1[0-6])$/.test(code)) return {code: '13055', name: 'Marseille'};
  return commune ?? {};
}

export function initInsee() {
  const byId = id => document.getElementById(id);
  const title = byId('insee-title');
  const period = byId('insee-period');
  const status = byId('insee-status');
  const metrics = byId('insee-metrics');
  const source = byId('insee-source');
  const method = byId('insee-method');
  const files = new Map();
  let request = 0;

  function load(file) {
    if (!files.has(file)) {
      files.set(file, fetch(base + file, {signal: AbortSignal.timeout(12000)}).then(response => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      }).catch(error => {
        files.delete(file);
        throw error;
      }));
    }
    return files.get(file);
  }

  return async commune => {
    const current = ++request;
    const {code, name} = communeIdentity(commune);
    const department = departmentCode(code);
    title.textContent = name || 'Chiffres Insee';
    period.textContent = '';
    metrics.hidden = true;
    method.hidden = true;
    source.href = department ? `${comparateur}?geo=COM-${code}+FE-1+METRO-1` : 'https://www.insee.fr/fr/statistiques/2521169';
    if (!department) {
      status.textContent = 'Recherchez une commune ou utilisez votre position pour consulter ses chiffres.';
      return;
    }
    status.textContent = 'Chargement des chiffres Insee…';
    try {
      const index = await load('index.json');
      const rows = index.departments.includes(department) ? await load(department + '.json') : {};
      if (current !== request) return;
      const row = rows[code];
      if (!row) {
        status.textContent = 'Chiffres communaux indisponibles dans cette édition de l’Insee.';
        return;
      }
      const values = Object.fromEntries(index.columns.map((key, i) => [key, row[i]]));
      const communeName = name || code;
      period.textContent = `Données ${index.year} · Code Insee ${code}`;
      byId('insee-counts').replaceChildren(...countMetrics.map(([key, label]) =>
        renderCount(key, label, values[key], index.medians[key], values.populationRank)));
      byId('insee-comparisons').replaceChildren(...comparisons.map(metric =>
        renderComparison(metric, communeName, values[metric.key], index.references[metric.key])));
      status.textContent = '';
      metrics.hidden = false;
      method.hidden = false;
    } catch {
      if (current === request) status.textContent = 'Les chiffres Insee sont momentanément indisponibles.';
    }
  };
}
