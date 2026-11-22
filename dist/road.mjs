import {snapshots} from './runtime.mjs';
import {shape} from './health.mjs';
import {departmentCode} from './violences.mjs';

const nf = new Intl.NumberFormat('fr-FR', {maximumFractionDigits: 1});
const liveDate = new Intl.DateTimeFormat('fr-FR', {dateStyle: 'short', timeStyle: 'short'});
const byId = id => document.getElementById(id);
const root = './baac/';
const meters = value => value < 1 ? `${Math.round(value * 1000)} m` : `${nf.format(value)} km`;
const rad = number => number * Math.PI / 180;
const distance = (a, b) => {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
};
const first = (node, name) => node.getElementsByTagNameNS('*', name)[0]?.textContent;
const coordinate = (value, bound) => value != null && value.trim() !== '' && Math.abs(Number(value)) <= bound;

function el(tag, value) {
  const node = document.createElement(tag);
  if (value != null) node.textContent = value;
  return node;
}

async function request(url, signal) {
  const response = await fetch(url, {signal: AbortSignal.any([signal, AbortSignal.timeout(20000)])});
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
}

export function parseLive(xml, now = Date.now()) {
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  const published = Date.parse(first(document, 'publicationTime'));
  if (!Number.isFinite(published) || document.getElementsByTagNameNS('*', 'parsererror').length) throw new Error('Flux DATEX II invalide');
  const events = new Map();
  for (const event of document.getElementsByTagNameNS('*', 'situationRecord')) {
    const type = event.getAttributeNS('http://www.w3.org/2001/XMLSchema-instance', 'type');
    if (type?.split(':').at(-1) !== 'Accident') continue;
    const starts = first(event, 'overallStartTime') || first(event, 'situationRecordCreationTime');
    const ends = Date.parse(first(event, 'overallEndTime'));
    if (first(event, 'validityStatus') === 'suspended' || Date.parse(starts) > now || ends <= now) continue;
    const locations = event.getElementsByTagNameNS('*', 'groupOfLocations')[0] || event;
    const lat = first(locations, 'latitude');
    const lon = first(locations, 'longitude');
    if (!coordinate(lat, 85) || !coordinate(lon, 180)) continue;
    const road = first(locations, 'roadNumber')?.replace(/^([A-Z]+)0+(?=\d)/, '$1');
    const note = first(event.getElementsByTagNameNS('*', 'generalPublicComment')[0] || event, 'value');
    const id = event.getAttribute('id') || `${lat}/${lon}/${starts}`;
    const version = Number(event.getAttribute('version'));
    if (events.has(id) && events.get(id).version > version) continue;
    events.set(id, {lat: Number(lat), lon: Number(lon), time: starts, road, note, version});
  }
  return {published, points: [...events.values()]};
}

function readRoadSnapshot({published, points}, now = Date.now()) {
  const time = Date.parse(published);
  if (!Number.isFinite(time)) throw new Error('Date de publication invalide');
  return {published: time, points: points
    .filter(point => !(Date.parse(point.time) > now || Date.parse(point.ends) <= now))
    .map(point => ({...point, road: point.road?.replace(/^([A-Z]+)0+(?=\d)/, '$1')}))};
}

function cellsAround(place, radius) {
  const latSpan = radius / 110;
  const lonSpan = Math.min(180, radius / (110 * Math.cos(rad(place.lat))));
  const keys = new Set();
  for (let lat = Math.floor(place.lat - latSpan); lat <= Math.floor(place.lat + latSpan); lat++) {
    for (let lon = Math.floor(place.lon - lonSpan); lon <= Math.floor(place.lon + lonSpan); lon++) {
      keys.add(`${lat}_${((lon + 180) % 360 + 360) % 360 - 180}`);
    }
  }
  return keys;
}

function mapView(svg, place, radius, points, focusPoint) {
  const width = 640;
  const height = 400;
  const span = Math.PI * 2 * 6371 * Math.cos(rad(place.lat));
  const zoom = Math.max(0, Math.min(18, Math.round(Math.log2(span * 160 / (256 * radius)))));
  const size = 256 * 2 ** zoom;
  const scale = 160 * span / (size * radius);
  const project = ({lat, lon}) => ({
    x: (lon + 180) / 360 * size,
    y: (1 - Math.asinh(Math.tan(rad(Math.max(-85, Math.min(85, lat))))) / Math.PI) * size / 2
  });
  const center = project(place);
  const left = center.x - width / (2 * scale);
  const top = center.y - height / (2 * scale);
  const tileKey = [place.lat, place.lon, radius].join('/');
  const tiles = svg.firstElementChild;
  if (tiles.dataset.key !== tileKey) {
    tiles.dataset.key = tileKey;
    tiles.replaceChildren();
    const limit = 2 ** zoom;
    for (let x = Math.floor(left / 256); x * 256 < left + width / scale; x++) {
      for (let y = Math.max(0, Math.floor(top / 256)); y < limit && y * 256 < top + height / scale; y++) {
        const url = new URL('https://data.geopf.fr/wmts');
        url.search = new URLSearchParams({
          SERVICE: 'WMTS', VERSION: '1.0.0', REQUEST: 'GetTile', LAYER: 'GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2',
          STYLE: 'normal', FORMAT: 'image/png', TILEMATRIXSET: 'PM', TILEMATRIX: zoom, TILEROW: y,
          TILECOL: (x % limit + limit) % limit
        });
        tiles.append(shape('image', {href: url.href, x: (x * 256 - left) * scale, y: (y * 256 - top) * scale,
          width: 256 * scale + .2, height: 256 * scale + .2}));
      }
    }
  }
  const plot = svg.lastElementChild;
  plot.replaceChildren(shape('circle', {cx: width / 2, cy: height / 2, r: 160, class: 'road-perimeter'}));
  const groups = new Map();
  for (const point of points) {
    const {x, y} = project(point);
    const dx = ((x - center.x + size * 1.5) % size) - size / 2;
    const cx = width / 2 + dx * scale;
    const cy = (y - top) * scale;
    const key = points.length > 150 ? `${Math.floor(cx / 14)}/${Math.floor(cy / 14)}` : groups.size;
    const group = groups.get(key);
    if (group) group.count++;
    else groups.set(key, {cx, cy, point, count: 1});
  }
  for (const {cx, cy, point, count} of [...groups.values()].reverse()) {
    const marker = shape('g', {'aria-hidden': 'true'});
    marker.append(shape('circle', {cx, cy, r: count > 1 ? Math.min(12, 6 + Math.log2(count)) : 5,
      class: point.fatal ? 'road-dot fatal' : 'road-dot'}));
    if (count > 1) {
      const label = shape('text', {x: cx, y: cy + 3, 'text-anchor': 'middle', class: 'road-cluster-label'});
      label.textContent = count;
      marker.append(label);
    }
    marker.onclick = () => focusPoint(point, count);
    plot.append(marker);
  }
  plot.append(shape('circle', {cx: width / 2, cy: height / 2, r: 5, class: 'road-center'}));
}

export function initRoad() {
  const section = byId('road');
  const radius = byId('road-radius');
  const fatal = byId('road-fatal');
  const status = byId('road-status');
  const detail = byId('road-detail');
  const list = byId('road-events');
  const more = byId('road-more');
  const refresh = byId('road-refresh');
  const history = byId('road-history');
  const grid = new Map();
  let mode;
  let place;
  let dept;
  let annual;
  let annualRequest;
  let live;
  let liveReadAt = 0;
  let timer;
  let controller;
  let rows = [];
  let shown = 20;

  function appendRows() {
    const items = rows.slice(list.childElementCount, shown).map(point => {
      const item = el('li');
      item.append(el('strong', point.title), el('span', point.subtitle));
      return item;
    });
    list.append(...items);
    more.hidden = shown >= rows.length;
  }

  function render(points, publication) {
    const km = Number(radius.value);
    rows = points.map(point => ({...point, distance: distance(place.position, point)}))
      .filter(point => point.distance <= km && (mode === 'accidents-live' || !fatal.checked || point.fatal))
      .sort((a, b) => a.distance - b.distance)
      .map(point => {
        const liveRecord = mode === 'accidents-live';
        const date = liveRecord ? Date.parse(point.time) : undefined;
        const time = liveRecord ? (Number.isFinite(date) ? liveDate.format(date) : 'Heure non communiquée')
          : point.day.split('-').reverse().join('/') + '/' + annual.year;
        return {...point, title: point.road || (point.fatal ? 'Accident mortel' : 'Accident signalé'),
          subtitle: [time, meters(point.distance), point.fatal && point.road ? 'Accident mortel' : '', point.note].filter(Boolean).join(' · ')};
      });
    status.textContent = rows.length ? `${nf.format(rows.length)} accident${rows.length > 1 ? 's' : ''} dans un rayon de ${km} km`
      : mode === 'accidents-live' ? `Aucun accident signalé dans le flux dans un rayon de ${km} km.`
      : `Aucun accident correspondant dans un rayon de ${km} km.`;
    if (publication) {
      status.textContent += ` · Flux du ${liveDate.format(publication)}`;
      if (Date.now() - publication > 2 * 3600000) status.textContent += ' · Publication ancienne';
    }
    detail.textContent = '';
    shown = 20;
    list.replaceChildren();
    appendRows();
    mapView(byId('road-map'), place.position, km, rows, (point, count) => {
      detail.replaceChildren(el('strong', point.title), el('p', point.subtitle));
      if (count > 1) detail.prepend(el('p', `${count} accidents regroupés · le plus proche est affiché`));
    });
  }

  function renderHistory() {
    const target = byId('road-history-bars');
    target.replaceChildren();
    if (!dept) {
      target.append(el('p', 'Sélectionnez un lieu pour identifier le département.'));
      return;
    }
    byId('road-history-title').textContent = `Évolution annuelle · Département ${dept}`;
    const values = Object.entries(annual.totals).map(([year, data]) => [year, data[dept]]);
    if (values.every(([, value]) => value == null)) {
      target.append(el('p', 'Données départementales non communiquées.'));
      return;
    }
    const max = Math.max(1, ...values.map(([, value]) => value ?? 0));
    const bars = el('ol');
    bars.className = 'violences-bars';
    for (const [year, value] of values) {
      const item = el('li');
      const meter = el('meter');
      meter.max = max;
      meter.value = value ?? 0;
      meter.setAttribute('aria-hidden', 'true');
      item.append(el('span', year), meter, el('strong', value == null ? 'Non communiqué' : nf.format(value)));
      bars.append(item);
    }
    target.append(bars);
  }

  async function load(force = false) {
    if (!mode) return;
    controller?.abort();
    controller = new AbortController();
    const {signal} = controller;
    const current = mode;
    status.textContent = 'Chargement des données…';
    detail.textContent = '';
    rows = [];
    list.replaceChildren();
    more.hidden = true;
    if (current === 'accidents') {
      mapView(byId('road-map'), place.position, Number(radius.value), [], () => {});
      history.hidden = true;
    }
    try {
      if (current === 'accidents-live') {
        if (force || !live || Date.now() - liveReadAt > 60000) {
          const response = await request(snapshots ? snapshots + 'road-accidents.json' : './api/road-accidents', signal);
          const result = snapshots ? readRoadSnapshot(await response.json()) : parseLive(await response.text());
          if (signal.aborted) return;
          live = result;
          liveReadAt = Date.now();
        }
        render(live.points, live.published);
      } else {
        annualRequest ??= request(root + 'index.json', new AbortController().signal)
          .then(response => response.json()).catch(error => { annualRequest = undefined; throw error; });
        annual = await annualRequest;
        if (signal.aborted) return;
        const keys = [...cellsAround(place.position, Number(radius.value))].filter(key => annual.cells.includes(key));
        const tiles = await Promise.all(keys.map(async key => {
          if (!grid.has(key)) grid.set(key, await (await request(root + key + '.json', signal)).json());
          return grid.get(key);
        }));
        if (signal.aborted) return;
        render(tiles.flatMap(tile => tile.map(([lat, lon, day, fatal, road]) => ({lat, lon, day, fatal, road: /^(?:n\/a|n\.c\.|-1)$/i.test(road) ? '' : road}))));
        history.hidden = false;
        renderHistory();
      }
    } catch {
      if (!signal.aborted) {
        status.textContent = current === 'accidents-live' ? 'Flux Bison Futé temporairement indisponible.' : 'Données historiques temporairement indisponibles.';
        mapView(byId('road-map'), place.position, Number(radius.value), [], () => {});
      }
    }
  }

  radius.onchange = () => load();
  fatal.onchange = () => load();
  refresh.onclick = () => load(true);
  more.onclick = () => { shown += 20; appendRows(); };

  function stop() {
    controller?.abort();
    clearInterval(timer);
    mode = undefined;
  }

  return {stop, show(key, nextPlace, lookupCommune) {
    if (mode === key && place === nextPlace) return;
    const changed = mode !== key;
    stop();
    mode = key;
    place = nextPlace;
    const isLive = mode === 'accidents-live';
    if (changed) radius.value = isLive ? '25' : '5';
    dept = departmentCode(place.commune?.code);
    section.hidden = false;
    byId('road-title').textContent = isLive ? 'Accidents en cours' : 'Accidents corporels de la route';
    byId('road-scope').textContent = isLive
      ? 'Accidents signalés par Bison Futé sur le réseau routier national non concédé. Le flux agrégé est publié environ toutes les heures.'
      : 'Accidents corporels enregistrés en 2025, avec leur localisation et leur date. Distances à vol d’oiseau.';
    byId('road-place').textContent = place.label || place.commune?.name || 'Autour de votre position';
    byId('road-fatal-label').hidden = isLive;
    byId('road-live-source').hidden = !isLive;
    byId('road-annual-source').hidden = isLive;
    history.hidden = true;
    refresh.hidden = !isLive;
    mapView(byId('road-map'), place.position, Number(radius.value), [], () => {});
    if (isLive) timer = setInterval(() => { if (!document.hidden) load(true); }, 300000);
    if (!isLive && !dept && !place.commune) {
      lookupCommune(place.position).then(commune => {
        if (mode !== key || place !== nextPlace) return;
        dept = departmentCode(commune?.code);
        if (!history.hidden) renderHistory();
      }).catch(() => {});
    }
    load();
  }};
}
