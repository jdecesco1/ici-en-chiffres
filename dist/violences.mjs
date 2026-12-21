import {initMapNavigation} from './map.mjs';
import {color, fit, initBoundaryUserLocation, polygons, shape} from './health.mjs';

const overseas = {'971': 'Guadeloupe', '972': 'Martinique', '973': 'Guyane', '974': 'La Réunion', '976': 'Mayotte'};
const number = new Intl.NumberFormat('fr-FR', {maximumFractionDigits: 1});
const ratio = value => `${number.format(value)} pour 1 000 hab.`;
const root = './violences-data/';
const withTimeout = async (url, signal) => {
  const signals = signal ? [signal] : [];
  const response = await fetch(url, {signal: AbortSignal.any([...signals, AbortSignal.timeout(12000)])});
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
};

function text(tag, value) {
  const el = document.createElement(tag);
  el.textContent = value;
  return el;
}

export function departmentCode(code) {
  return /^(?:\d{5}|2[AB]\d{3})$/.test(code ?? '') ? code.slice(0, /^9[78]/.test(code) ? 3 : 2) : '';
}

export function initViolences() {
  const byId = id => document.getElementById(id);
  const map = byId('violences-map');
  initMapNavigation(map);
  const select = byId('violences-department');
  const detail = byId('violences-detail');
  const local = byId('violences-commune');
  const history = byId('violences-history');
  const paths = new Map();
  const projections = new Map();
  const drawUserLocation = initBoundaryUserLocation(map, projections);
  const communeFiles = new Map();
  let mapRequest;
  let dataset;
  let activePlace;
  let commune;

  function render() {
    if (!dataset) return;
    const {year, edition, values} = dataset;
    const code = select.value;
    const rows = values[code];
    const [count, rate] = rows?.[year] ?? [];
    const ceiling = Math.max(1, ...Object.values(values).map(dept => dept[year]?.[1] ?? 0));
    byId('violences-max').textContent = ratio(ceiling);
    for (const [key, path] of paths) {
      path.setAttribute('fill', color(values[key]?.[year]?.[1] ?? undefined, ceiling));
      path.classList.toggle('selected', key === code);
      if (key === code) path.parentElement.append(path);
    }
    drawUserLocation();
    detail.replaceChildren(text('h3', code ? select.selectedOptions[0].textContent : 'Choisissez un département'),
      text('p', `Année ${year} · Édition ${edition}`));
    if (code) {
      detail.append(text('p', Number.isFinite(count) ? `${number.format(count)} victimes enregistrées` : 'Non communiqué'));
      if (Number.isFinite(rate)) detail.append(text('p', ratio(rate)));
    }
    local.replaceChildren();
    if (commune && departmentCode(commune.code) === code) {
      local.append(text('h4', commune.name || commune.code));
      const rows = communeFiles.get(code);
      const entry = rows?.[commune.code]?.[year];
      if (rows === null) local.append(text('p', 'Données communales indisponibles.'));
      else if (!rows) local.append(text('p', 'Chargement des données communales…'));
      else if (Number.isFinite(entry?.[0])) {
        local.append(text('p', `${number.format(entry[0])} victimes enregistrées`));
        if (Number.isFinite(entry[1])) local.append(text('p', ratio(entry[1])));
      } else local.append(text('p', 'Non communiqué'));
    } else {
      local.append(text('p', 'Recherchez une commune ou utilisez le GPS pour voir son détail.'));
    }
    history.replaceChildren();
    if (!rows) return;
    const list = text('ol', '');
    list.className = 'violences-bars';
    const max = Math.max(1, ...Object.values(rows).map(row => row[1] ?? 0));
    for (let date = year - 4; date <= year; date++) {
      const value = rows[date]?.[1];
      const item = text('li', '');
      item.append(text('span', date));
      if (Number.isFinite(value)) {
        const meter = document.createElement('meter');
        meter.min = 0;
        meter.max = max;
        meter.value = value;
        meter.setAttribute('aria-hidden', 'true');
        item.append(meter, text('strong', ratio(value)));
      } else item.append(text('span', ''), text('span', 'Non communiqué'));
      list.append(item);
    }
    history.append(list);
  }

  function addFeature(feature, project) {
    const {code, nom} = feature.properties;
    const d = polygons(feature).flatMap(polygon => polygon.map(ring =>
      'M' + ring.map(project).join('L') + 'Z')).join('');
    const path = shape('path', {d});
    const title = shape('title', {});
    title.textContent = nom;
    path.append(title);
    path.onclick = () => { select.value = code; render(); };
    map.append(path);
    paths.set(code, path);
    projections.set(feature, project);
  }

  async function initMap() {
    dataset = await withTimeout(root + 'departements.json');
    const {features} = dataset;
    const mainland = features.filter(({properties: {code}}) => !/^9[78]/.test(code));
    const projection = fit(mainland, [8, 5, 424, 315], 46.5);
    mainland.forEach(feature => addFeature(feature, projection));
    Object.entries(overseas).forEach(([code, name], index) => {
      const feature = features.find(item => item.properties.code === code);
      if (!feature) return;
      const left = index * 88;
      map.append(shape('rect', {x: left + 4, y: 328, width: 80, height: 66, rx: 5, fill: '#e0edea'}));
      addFeature(feature, fit([feature], [left + 14, 332, 60, 42], polygons(feature)[0][0][0][1]));
      const label = shape('text', {x: left + 44, y: 387, 'text-anchor': 'middle'});
      label.textContent = name;
      map.append(label);
    });
    const labels = new Map(features.map(({properties}) => [properties.code, properties.nom]));
    select.replaceChildren(new Option('Choisir un département', ''));
    for (const code of Object.keys(dataset.values).sort((a, b) => a.localeCompare(b, 'fr'))) {
      select.add(new Option(`${code} · ${labels.get(code) || code}`, code));
    }
    select.disabled = false;
    byId('violences-legend').hidden = false;
  }

  select.addEventListener('change', render);
  return async place => {
    if (activePlace === place) return;
    activePlace = place;
    try {
      mapRequest ??= initMap();
      await mapRequest;
    } catch {
      mapRequest = undefined;
      if (activePlace === place) {
        activePlace = undefined;
        detail.textContent = 'Les données départementales sont momentanément indisponibles.';
      }
      return;
    }
    if (activePlace !== place) return;
    commune = place.commune;
    const code = departmentCode(commune?.code);
    select.value = code in dataset.values ? code : '';
    render();
    if (!select.value || communeFiles.has(code)) return;
    try {
      communeFiles.set(code, await withTimeout(root + `communes-${code}.json`));
      if (activePlace === place) render();
    } catch {
      communeFiles.set(code, null);
      if (activePlace === place) render();
    }
  };
}
