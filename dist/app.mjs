import {initHealthMap} from './health.mjs';
import {geocode, labels, nearby} from './data.mjs';

const byId = id => document.getElementById(id);
const filters = [...document.querySelectorAll('[data-filter]')];
const categories = Object.keys(labels);
const colors = {service: '#185340', school: '#244dad', fuel: '#9b4519'};
const map = byId('map');
const tiles = byId('tiles');
const markers = byId('markers');
const results = byId('results');
const status = byId('results-status');
const locationStatus = byId('location-status');
const suggestions = byId('suggestions');
const radius = byId('radius');
const gps = byId('gps');
const number = new Intl.NumberFormat('fr-FR', {maximumFractionDigits: 1});
const price = new Intl.NumberFormat('fr-FR', {style: 'currency', currency: 'EUR', minimumFractionDigits: 3});
const date = new Intl.DateTimeFormat('fr-FR', {dateStyle: 'short', timeStyle: 'short'});

let center = {lat: 48.85, lon: 2.35, name: 'Paris', detail: 'Aperçu autour de Paris', code: '75105'};
let filter = 'all';
let zoom = 12;
let rows = [];
let errors = [];
let loading = true;
let dataRequest;
let locationRequest;
let tileKey = '';
const locateHealthRegion = initHealthMap(center);

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function addLink(parent, label, value) {
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol)) return;
    const link = element('a', label);
    link.href = url.href;
    parent.append(link);
  } catch {
    // A source may omit a website or provide an invalid URL.
  }
}

function project(point) {
  const scale = 256 * 2 ** zoom;
  const latitude = Math.max(-85, Math.min(85, point.lat)) * Math.PI / 180;
  return {x: scale * (point.lon + 180) / 360, y: scale * (1 - Math.asinh(Math.tan(latitude)) / Math.PI) / 2};
}

function shownRows() {
  if (filter !== 'all') return rows.filter(row => row.kind === filter);
  return categories.flatMap(kind => rows.filter(row => row.kind === kind).slice(0, 6))
    .sort((a, b) => a.distance - b.distance);
}

function drawMap() {
  const origin = project(center);
  const left = origin.x - map.clientWidth / 2;
  const top = origin.y - map.clientHeight / 2;
  const key = [zoom, left, top, map.clientWidth, map.clientHeight].join('/');
  if (tileKey !== key) {
    tileKey = key;
    const layer = document.createDocumentFragment();
    const capacity = 2 ** zoom;
    for (let x = Math.floor(left / 256); x * 256 < left + map.clientWidth; x++) {
      for (let y = Math.max(0, Math.floor(top / 256)); y < capacity && y * 256 < top + map.clientHeight; y++) {
        const image = element('img');
        image.alt = '';
        const wrapped = (x % capacity + capacity) % capacity;
        const url = new URL('https://data.geopf.fr/wmts');
        url.search = new URLSearchParams({
          SERVICE: 'WMTS', VERSION: '1.0.0', REQUEST: 'GetTile', LAYER: 'GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2',
          STYLE: 'normal', FORMAT: 'image/png', TILEMATRIXSET: 'PM', TILEMATRIX: zoom, TILEROW: y, TILECOL: wrapped
        });
        image.src = url.href;
        image.onerror = () => image.remove();
        image.style.left = `${x * 256 - left}px`;
        image.style.top = `${y * 256 - top}px`;
        layer.append(image);
      }
    }
    tiles.replaceChildren(layer);
  }
  markers.replaceChildren();
  shownRows().forEach((row, index) => {
    const {x, y} = project(row);
    const dx = x - left;
    const dy = y - top;
    if (dx < 14 || dy < 14 || dx > map.clientWidth - 14 || dy > map.clientHeight - 14) return;
    const pin = element('button', String(index + 1), 'pin');
    pin.type = 'button';
    pin.style.left = `${dx}px`;
    pin.style.top = `${dy}px`;
    pin.style.setProperty('--marker', colors[row.kind]);
    pin.setAttribute('aria-label', row.name + ', ' + row.address);
    pin.onclick = () => byId('result-' + index)?.focus();
    markers.append(pin);
  });
  const originPin = element('span', '', 'pin origin');
  originPin.style.left = '50%';
  originPin.style.top = '50%';
  originPin.style.pointerEvents = 'none';
  originPin.setAttribute('role', 'img');
  originPin.setAttribute('aria-label', 'Centre de la recherche');
  markers.append(originPin);
}

function render() {
  byId('place').textContent = center.name;
  byId('place-detail').textContent = center.detail;
  results.replaceChildren();
  const visible = shownRows();
  const failed = errors.filter(kind => filter === 'all' || kind === filter).map(kind => labels[kind]);
  const count = visible.length ? `${visible.length} résultat${visible.length === 1 ? '' : 's'} affiché${visible.length === 1 ? '' : 's'}` : 'Aucun résultat à afficher';
  status.textContent = loading ? 'Recherche des données officielles…' : [count, failed.length ? 'Sources indisponibles · ' + failed.join(', ') : ''].filter(Boolean).join(' — ');
  visible.forEach((row, index) => {
    const card = element('article', '', 'card');
    card.id = 'result-' + index;
    card.tabIndex = -1;
    const meta = element('div', '', 'meta');
    meta.append(element('span', `${index + 1}. ${labels[row.kind]}`),
      element('span', row.distance < 1 ? `${Math.round(row.distance * 1000)} m` : `${number.format(row.distance)} km`));
    card.append(meta, element('h3', row.name), element('p', row.address));
    if (row.detail) card.append(element('small', row.detail));
    if (row.prices) {
      const list = element('ul', '', 'prices');
      for (const item of row.prices) {
        const stamp = item.date && Number.isFinite(Date.parse(item.date)) ? ' · ' + date.format(new Date(item.date)) : '';
        list.append(element('li', `${item.fuel} ${price.format(item.value)}/L${stamp}${item.unavailable ? ' · signalé indisponible' : ''}`));
      }
      card.append(row.prices.length ? list : element('small', 'Aucun prix publié'));
    }
    addLink(card, 'Site officiel', row.url);
    addLink(card, 'Voir sur cartes.gouv.fr', `https://cartes.gouv.fr/explorer-les-cartes/?c=${row.lon},${row.lat}&z=16`);
    results.append(card);
  });
  drawMap();
}

async function refresh() {
  dataRequest?.abort();
  const request = new AbortController();
  dataRequest = request;
  rows = [];
  errors = [];
  loading = true;
  render();
  const responses = await Promise.allSettled(categories.map(kind => nearby(kind, center, Number(radius.value), request.signal)));
  if (request.signal.aborted) return;
  for (const [index, response] of responses.entries()) {
    if (response.status === 'fulfilled') rows.push(...response.value);
    else errors.push(categories[index]);
  }
  loading = false;
  render();
}

function startLocation() {
  locationRequest?.abort();
  const request = new AbortController();
  locationRequest = request;
  suggestions.hidden = true;
  gps.disabled = false;
  return request;
}

function fromFeature(feature) {
  const [lon, lat] = feature.geometry.coordinates;
  const {city, label, citycode} = feature.properties;
  return {lat, lon, code: citycode, name: city || label, detail: label};
}

function choose(place) {
  center = place;
  locateHealthRegion(center);
  zoom = zoomForRadius();
  locationStatus.textContent = '';
  suggestions.hidden = true;
  refresh();
}

function zoomForRadius() {
  return ({2: 13, 5: 12, 10: 11, 25: 10})[radius.value];
}

gps.onclick = () => {
  const request = startLocation();
  if (!navigator.geolocation) {
    locationStatus.textContent = 'GPS indisponible. Recherchez une commune ou une adresse.';
    return;
  }
  gps.disabled = true;
  locationStatus.textContent = 'Localisation en cours…';
  navigator.geolocation.getCurrentPosition(async ({coords}) => {
    if (request.signal.aborted) return;
    const lat = Number(coords.latitude.toFixed(5));
    const lon = Number(coords.longitude.toFixed(5));
    let resolved;
    try {
      const features = await geocode('reverse', {lat, lon, limit: 1}, request.signal);
      const [match] = features ?? [];
      // A distant geocoding match does not establish a commune for this GPS fix.
      if (match && Number(match.properties.distance) <= 3000) resolved = fromFeature(match);
    } catch {
      // Nearby coordinate-based queries can still run without a reverse-geocoding match.
    }
    if (request.signal.aborted) return;
    gps.disabled = false;
    choose({...resolved, lat, lon, name: resolved?.name || 'Votre position',
      detail: `GPS · ${resolved?.detail || 'Adresse non déterminée'}`});
  }, () => {
    if (request.signal.aborted) return;
    gps.disabled = false;
    locationStatus.textContent = 'Position indisponible. Vous pouvez rechercher une commune ou une adresse.';
  }, {timeout: 10000, maximumAge: 60000});
};

byId('search').onsubmit = async event => {
  event.preventDefault();
  const request = startLocation();
  const q = byId('query').value.trim();
  if (q.length < 3) {
    locationStatus.textContent = 'Saisissez au moins trois caractères.';
    return;
  }
  locationStatus.textContent = 'Recherche d’adresses…';
  try {
    const features = await geocode('search', {q, limit: 5}, request.signal);
    if (request.signal.aborted) return;
    suggestions.replaceChildren();
    for (const feature of features) {
      const place = fromFeature(feature);
      const item = element('li');
      const button = element('button', place.detail);
      button.type = 'button';
      button.onclick = () => choose(place);
      item.append(button);
      suggestions.append(item);
    }
    suggestions.hidden = !features.length;
    locationStatus.textContent = features.length ? 'Choisissez un lieu dans les résultats.' : 'Aucun lieu trouvé.';
  } catch {
    if (!request.signal.aborted) locationStatus.textContent = 'La recherche IGN est momentanément indisponible.';
  }
};

radius.onchange = () => { zoom = zoomForRadius(); refresh(); };
for (const button of filters) {
  button.onclick = () => {
    filter = button.dataset.filter;
    for (const item of filters) item.setAttribute('aria-pressed', String(item === button));
    render();
  };
}
byId('zoom-in').onclick = () => { zoom = Math.min(18, zoom + 1); drawMap(); };
byId('zoom-out').onclick = () => { zoom = Math.max(4, zoom - 1); drawMap(); };
new ResizeObserver(drawMap).observe(map);
refresh();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
