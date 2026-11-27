import {initMapNavigation} from './map.mjs';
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

function mapView(svg, place, radius, points, view, selected, focusPoint) {
  const width = 640;
  const height = 400;
  const span = Math.PI * 2 * 6371 * Math.cos(rad(place.lat));
  const pixelsPerWorld = 160 * span / radius * view.zoom;
  const zoom = Math.max(0, Math.min(18, Math.round(Math.log2(pixelsPerWorld / 256))));
  const limit = 2 ** zoom;
  const size = 256 * limit;
  const scale = pixelsPerWorld / size;
  const project = ({lat, lon}) => ({
    x: (lon + 180) / 360 * size,
    y: (1 - Math.asinh(Math.tan(rad(Math.max(-85, Math.min(85, lat))))) / Math.PI) * size / 2
  });
  const center = project(place);
  const centerX = (width / 2 - view.x) * view.zoom;
  const centerY = (height / 2 - view.y) * view.zoom;
  const left = center.x - centerX / scale;
  const top = center.y - centerY / scale;
  const tiles = svg.firstElementChild;
  const previousTiles = new Map([...tiles.children].map(tile => [tile.dataset.key, tile]));
  for (let x = Math.floor(left / 256); x * 256 < left + width / scale; x++) {
    for (let y = Math.max(0, Math.floor(top / 256)); y < limit && y * 256 < top + height / scale; y++) {
      const key = `${zoom}/${x}/${y}`;
      let tile = previousTiles.get(key);
      previousTiles.delete(key);
      if (!tile) {
        const column = (x % limit + limit) % limit;
        tile = shape('image', {href: `https://tile.openstreetmap.org/${zoom}/${column}/${y}.png`});
        tile.dataset.key = key;
        tiles.append(tile);
      }
      tile.setAttribute('x', (x * 256 - left) * scale);
      tile.setAttribute('y', (y * 256 - top) * scale);
      tile.setAttribute('width', 256 * scale + .2);
      tile.setAttribute('height', 256 * scale + .2);
    }
  }
  for (const tile of previousTiles.values()) tile.remove();

  const plot = svg.lastElementChild;
  const groups = new Map();
  for (const point of points) {
    const {x, y} = project(point);
    const dx = ((x - center.x + size * 1.5) % size) - size / 2;
    const cx = centerX + dx * scale;
    const cy = (y - top) * scale;
    if (cx < 0 || cx > width || cy < 0 || cy > height) continue;
    const key = points.length > 150 && point !== selected ? `${Math.floor(cx / 14)}/${Math.floor(cy / 14)}` : point;
    const group = groups.get(key);
    if (group) group.count++;
    else groups.set(key, {cx, cy, point, count: 1});
  }
  const markers = document.createDocumentFragment();
  for (const {cx, cy, point, count} of [...groups.values()].reverse()) {
    const marker = shape('g', {'aria-hidden': 'true'});
    const title = shape('title', {});
    title.textContent = count > 1 ? `${count} accidents` : point.title;
    const dot = shape('circle', {cx, cy, r: count > 1 ? Math.min(12, 6 + Math.log2(count)) : point === selected ? 7 : 5,
      class: 'road-dot' + (point.fatal ? ' fatal' : '') + (point === selected ? ' selected' : '')});
    marker.append(title, dot);
    if (count > 1) {
      const label = shape('text', {x: cx, y: cy + 3, 'text-anchor': 'middle', class: 'road-cluster-label'});
      label.textContent = count;
      marker.append(label);
    }
    marker.onclick = () => focusPoint(point, count, [cx / width, cy / height]);
    markers.append(marker);
  }
  plot.replaceChildren(shape('circle', {cx: centerX, cy: centerY, r: 160 * view.zoom, class: 'road-perimeter'}),
    markers, shape('circle', {cx: centerX, cy: centerY, r: 5, class: 'road-center'}));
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
  let selected;
  let view = {x: 0, y: 0, zoom: 1};
  const svg = byId('road-map');
  const navigation = initMapNavigation(svg, nextView => {
    view = nextView;
    drawMap();
  });

  function drawMap() {
    if (place) mapView(svg, place.position, Number(radius.value), rows, view, selected, selectAccident);
  }

  function selectAccident(point, count = 1, anchor) {
    selected = point;
    detail.replaceChildren(el('strong', point.title), el('p', point.subtitle));
    if (count > 1) {
      detail.prepend(el('p', `${count} accidents regroupés · le plus proche est affiché`));
      navigation.zoomBy(2, anchor, [.5, .5]);
    } else {
      drawMap();
    }
    for (const button of list.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(rows[Number(button.dataset.row)] === point));
    }
  }

  function appendRows() {
    const offset = list.childElementCount;
    const items = rows.slice(offset, shown).map((point, index) => {
      const item = el('li');
      const button = el('button');
      button.type = 'button';
      button.dataset.row = offset + index;
      button.setAttribute('aria-pressed', String(point === selected));
      button.append(el('strong', point.title), el('span', point.subtitle));
      button.onclick = () => selectAccident(point);
      item.append(button);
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
    drawMap();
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

  async function load(force = false, resetView = false) {
    if (!mode) return;
    controller?.abort();
    controller = new AbortController();
    const {signal} = controller;
    const current = mode;
    status.textContent = 'Chargement des données…';
    detail.textContent = '';
    rows = [];
    selected = undefined;
    list.replaceChildren();
    more.hidden = true;
    if (resetView) navigation.reset();
    else drawMap();
    if (current === 'accidents') history.hidden = true;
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
        drawMap();
      }
    }
  }

  radius.onchange = () => load(false, true);
  fatal.onchange = () => load();
  refresh.onclick = () => load(true);
  more.onclick = () => { shown += 20; appendRows(); };

  function stop() {
    controller?.abort();
    clearInterval(timer);
    mode = undefined;
  }

  return {stop, show(key, nextPlace) {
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
    load(false, true);
    if (isLive) timer = setInterval(() => { if (!document.hidden) load(true); }, 300000);
  }};
}
