import {shape} from './health.mjs';
import {drawOsmTiles, getUserPosition, initMapNavigation, initUserLocation, mercator} from './map.mjs';

const geocoder = 'https://data.geopf.fr/geocodage/search';
export const clean = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
export const normalize = value => clean(value).normalize('NFD').replace(/\p{M}|[^\p{L}\p{N}]/gu, '').toLowerCase();

export async function getJson(url, signal, timeout = 12000) {
  const response = await fetch(url, {cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)])});
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export function mapAddress({number, street: way, extra, postcode, town, country}) {
  number = clean(number);
  const road = clean(way);
  const street = [number, road].filter(Boolean).join(' ');
  postcode = clean(postcode);
  town = clean(town);
  const city = [postcode, town].filter(Boolean).join(' ');
  const label = [street, clean(extra), city, clean(country)].filter(Boolean).join(', ');
  const query = [street, city].filter(Boolean).join(' ');
  const townKey = normalize(town.replace(/\bcedex\b.*$/i, '')
    .replace(/^(Paris|Lyon|Marseille)\s+\d{1,2}(?:e|ème|eme|er)?\b.*$/i, '$1'));
  return label ? {label, number, postcode, townKey, query, key: normalize(query),
    canLocate: Boolean(number && road && /^\d{5}$/.test(postcode) && townKey)} : null;
}

async function locate(address, signal) {
  const url = new URL(geocoder);
  url.search = new URLSearchParams({q: address.query, postcode: address.postcode, type: 'housenumber', limit: 3});
  const {features} = await getJson(url, signal);
  for (const {properties, geometry} of features) {
    const [lon, lat] = geometry?.coordinates || [];
    if (properties?.type === 'housenumber' && properties.postcode === address.postcode &&
        [properties.city, properties.oldcity, properties.district].some(city => normalize(city) === address.townKey) &&
        normalize(properties.housenumber) === normalize(address.number) && properties.score >= .72 &&
        Number.isFinite(lat) && Math.abs(lat) <= 85 && Number.isFinite(lon) && Math.abs(lon) <= 180) return mercator({lat, lon});
  }
  return null;
}

const markerStyles = {
  creation: ['#17804a', 'plus'],
  immatriculation: ['#3675b5', 'square'],
  modification: ['#8063ad', 'diamond'],
  radiation: ['#69737d', 'minus'],
  vente: ['#d47819', 'triangle'],
  collective: ['#c7443e', 'hexagon'],
  conciliation: ['#a34378', 'equals'],
  dpc: ['#627d91', 'square'],
  PC: ['#0868ad', 'house'],
  DP: ['#6b4bb1', 'document'],
  PA: ['#17715b', 'plots'],
  PD: ['#b73740', 'demolition']
};

const iconPaths = {
  diamond: 'M0 -10 L9 0 L0 10 L-9 0 Z',
  triangle: 'M0 -10 L10 8 L-10 8 Z',
  hexagon: 'M-8 -5 L0 -10 L8 -5 L8 5 L0 10 L-8 5 Z',
  minus: 'M-9 -3 H9 V3 H-9 Z',
  plus: 'M-3 -9 H3 V-3 H9 V3 H3 V9 H-3 V3 H-9 V-3 H-3 Z',
  equals: 'M-8 -7 H8 V-2 H-8 Z M-8 2 H8 V7 H-8 Z',
  house: 'M-11 -1 L0 -10 L11 -1 H8 V9 H2 V3 H-2 V9 H-8 V-1 Z',
  document: 'M-7 -10 H2 L8 -4 V10 H-7 Z M1 -8 V-3 H6 Z M-4 0 H5 V2 H-4 Z M-4 4 H5 V6 H-4 Z',
  plots: 'M-9 -9 H-1 V9 H-9 Z M1 -9 H9 V-1 H1 Z M1 1 H9 V9 H1 Z',
  demolition: 'M-10 -6 L-6 -10 L0 -4 L6 -10 L10 -6 L4 0 L10 6 L6 10 L0 4 L-6 10 L-10 6 L-4 0 Z'
};

function markerIcon(family) {
  const [fill, icon] = markerStyles[family] || ['#145b52', 'circle'];
  const attrs = {fill, 'data-icon': icon, 'aria-hidden': 'true'};
  if (icon === 'circle') return shape('circle', {...attrs, r: 9});
  if (icon === 'square') return shape('rect', {...attrs, x: -8, y: -8, width: 16, height: 16, rx: 2});
  return shape('path', {...attrs, d: iconPaths[icon], 'fill-rule': 'evenodd'});
}

export function initAddressMap(prefix, subject, legendLabels) {
  const byId = suffix => document.getElementById(`${prefix}-${suffix}`);
  const section = byId('map-section');
  const svg = byId('map');
  const frame = svg.parentElement;
  const status = byId('map-status');
  const hint = byId('map-hint');
  const detail = byId('map-detail');
  const isBodacc = prefix === 'bodacc';
  const legend = byId('map-legend');
  if (legend && legendLabels) {
    for (const [family, label] of Object.entries(legendLabels)) {
      const entry = document.createElement('li');
      const symbol = shape('svg', {viewBox: '-12 -12 24 24', 'aria-hidden': 'true'});
      symbol.append(markerIcon(family));
      entry.append(symbol, label);
      legend.append(entry);
    }
  }
  const {width, height} = svg.viewBox.baseVal;
  const [tiles, plot] = svg.children;
  const locations = new Map();
  const markers = new Map();
  const addresses = new Map();
  const geocodeCache = new Map();
  const geocodeCacheLimit = 1000;
  let request;
  let queue;
  let selected;
  let focusedNotice;
  let pendingNotice;
  const wrap = dx => ((dx + 1.5) % 1) - .5;
  const navigation = initMapNavigation(svg, draw, {
    isFocused: () => Boolean(focusedNotice),
    clearFocus: clearSelection
  });
  const drawUserLocation = initUserLocation(svg, navigation.refresh);

  function clearSelection() {
    if (pendingNotice) pendingNotice.mapStatus.textContent = '';
    pendingNotice = undefined;
    focusedNotice?.item.classList.remove('address-notice-selected');
    focusedNotice = undefined;
    selected = undefined;
    detail.hidden = true;
    detail.replaceChildren();
  }

  function noticeLink({item, names, date}) {
    const link = document.createElement('a');
    link.href = `#${item.id}`;
    link.textContent = `${names.join(' · ')} · ${date}`;
    link.onclick = event => {
      event.preventDefault();
      item.focus({preventScroll: true});
      item.scrollIntoView({block: 'start'});
    };
    return link;
  }

  function select(point) {
    if (pendingNotice) pendingNotice.mapStatus.textContent = '';
    pendingNotice = undefined;
    selected = point;
    navigation.refresh();
    const heading = document.createElement('strong');
    heading.textContent = [...point.labels].join(' · ');
    detail.replaceChildren(heading);
    if (point.families.size) {
      const families = document.createElement('p');
      families.className = 'address-map-types';
      families.textContent = [...point.families.values()].join(' · ');
      detail.append(families);
    }
    const list = document.createElement('ul');
    for (const notice of point.notices) {
      const entry = document.createElement('li');
      entry.append(noticeLink(notice));
      list.append(entry);
    }
    detail.append(list);
    detail.hidden = false;
  }

  function focusNotice(notice) {
    if (pendingNotice) pendingNotice.mapStatus.textContent = '';
    pendingNotice = undefined;
    const {addresses, points, mapStatus} = notice;
    if (!notice.located && addresses.some(address => address.canLocate)) {
      pendingNotice = notice;
      mapStatus.textContent = 'Localisation de l’adresse…';
      return;
    }
    if (!points.size) {
      mapStatus.textContent = addresses.length ? 'Adresse non localisée sur la carte.' : 'Aucune adresse publiée dans ce dossier.';
      return;
    }

    clearSelection();
    focusedNotice = notice;
    notice.item.classList.add('address-notice-selected');
    navigation.reset();
    const mappedAddresses = document.createElement('ul');
    for (const location of points) {
      const entry = document.createElement('li');
      entry.textContent = [...location.labels].join(' · ');
      mappedAddresses.append(entry);
    }
    detail.replaceChildren(noticeLink(notice), mappedAddresses);
    detail.hidden = false;
    svg.focus({preventScroll: true});
    section.scrollIntoView({block: 'start'});
  }

  function draw(view) {
    const points = [...locations.values()];
    if (!points.length) return;
    const extent = focusedNotice ? [...focusedNotice.points] : [...points];
    const anchor = extent[0];
    const user = getUserPosition();
    if (user && !focusedNotice) {
      const position = mercator(user);
      const localWorldKm = 40075 * Math.cos(Math.min(Math.abs(user.lat), 85) * Math.PI / 180);
      // Include a nearby GPS fix without expanding a local map to a distant location.
      const nearby = points.some(point =>
        Math.hypot(wrap(point.x - position.x), point.y - position.y) * localWorldKm <= 15);
      if (nearby) extent.push(position);
    }
    const xs = extent.map(point => wrap(point.x - anchor.x));
    const ys = extent.map(point => point.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    const center = {x: anchor.x + (minX + maxX) / 2, y: (minY + maxY) / 2};
    const fit = Math.min(256 * 2 ** (focusedNotice ? 17 : 15),
      (width - 160) / (maxX - minX), (height - 112) / (maxY - minY));
    const pixelsPerWorld = fit * view.zoom;
    const centerX = (width / 2 - view.x) * view.zoom;
    const centerY = (height / 2 - view.y) * view.zoom;
    drawOsmTiles(tiles, {width, height, center, pixelsPerWorld, centerX, centerY});
    const project = point => [
      centerX + wrap(point.x - center.x) * pixelsPerWorld,
      centerY + (point.y - center.y) * pixelsPerWorld
    ];
    for (const point of points) {
      let marker = markers.get(point);
      if (!marker) {
        marker = shape('g', {class: 'address-marker', role: 'button', 'aria-pressed': 'false'});
        marker.onclick = () => select(point);
        marker.onkeydown = event => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          select(point);
        };
        marker.append(shape('title', {}));
        markers.set(point, marker);
        plot.append(marker);
      }
      const families = [...point.families.keys()];
      const shownFamilies = isBodacc ? families.slice(0, 1) : families;
      const iconKey = shownFamilies.join(',');
      if (marker.dataset.families !== iconKey) {
        const icons = (shownFamilies.length ? shownFamilies : [undefined]).map((family, index, entries) => {
          const icon = markerIcon(family);
          const shift = (index - (entries.length - 1) / 2) * 22;
          icon.setAttribute('transform', `translate(${shift} 0)`);
          return icon;
        });
        marker.replaceChildren(marker.firstElementChild, ...icons);
        marker.dataset.families = iconKey;
      }
      const label = [...point.labels, ...point.families.values()].join(' · ');
      const highlighted = String(point === selected || Boolean(focusedNotice?.points.has(point)));
      if (marker.getAttribute('aria-pressed') !== highlighted) {
        marker.setAttribute('aria-pressed', highlighted);
        if (highlighted === 'true' && document.activeElement !== marker) plot.append(marker);
      }
      marker.setAttribute('aria-label', label);
      marker.firstElementChild.textContent = label;
      const [x, y] = project(point);
      marker.setAttribute('transform', `translate(${x} ${y})`);
      const visible = x >= 0 && x <= width && y >= 0 && y <= height;
      marker.setAttribute('visibility', visible ? 'visible' : 'hidden');
      marker.setAttribute('tabindex', visible ? 0 : -1);
    }
    drawUserLocation(position => {
      const [x, y] = project(mercator(position));
      if (x >= 0 && x <= width && y >= 0 && y <= height) return [x, y];
    });
  }

  function reset() {
    request?.abort();
    request = new AbortController();
    queue = Promise.resolve();
    locations.clear();
    markers.clear();
    addresses.clear();
    tiles.replaceChildren();
    plot.replaceChildren();
    drawUserLocation();
    clearSelection();
    section.hidden = frame.hidden = hint.hidden = true;
    navigation.reset();
  }

  function add(notices) {
    if (!notices.length) return;
    for (const notice of notices) {
      notice.showOnMap.onclick = () => focusNotice(notice);
      notice.item.onclick = event => {
        if (!event.target.closest('a, button, details') && !window.getSelection()?.toString()) focusNotice(notice);
      };
    }
    section.hidden = false;
    const {signal} = request;
    status.textContent = `Localisation ${subject}…`;
    queue = queue.then(async () => {
      if (signal.aborted) return;
      const entries = new Map();
      for (const notice of notices) {
        for (const address of notice.addresses) {
          if (!address.canLocate) continue;
          if (!entries.has(address.key)) entries.set(address.key, {address, notices: new Set()});
          entries.get(address.key).notices.add(notice);
        }
      }
      function addLocation(entry, result) {
        if (!result) return;
        const position = `${result.x}/${result.y}`;
        if (!locations.has(position)) {
          locations.set(position, {...result, labels: new Set(), notices: new Set(), families: new Map()});
        }
        const point = locations.get(position);
        point.labels.add(entry.address.label);
        for (const notice of entry.notices) {
          point.notices.add(notice);
          if (notice.family) point.families.set(notice.family, notice.familyLabel || notice.family);
          notice.points.add(point);
        }
      }

      for (const [key, entry] of entries) {
        if (!geocodeCache.has(key)) continue;
        const result = geocodeCache.get(key);
        addresses.set(key, result);
        addLocation(entry, result);
        entries.delete(key);
      }
      if (locations.size && entries.size && isBodacc) {
        frame.hidden = hint.hidden = false;
        navigation.refresh();
      }
      const pending = entries.entries();
      async function worker() {
        for (const [key, entry] of pending) {
          if (signal.aborted) return;
          if (!addresses.has(key)) {
            try {
              const result = await locate(entry.address, signal);
              if (signal.aborted) return;
              addresses.set(key, result);
              if (isBodacc) {
                geocodeCache.set(key, result);
                if (geocodeCache.size > geocodeCacheLimit) geocodeCache.delete(geocodeCache.keys().next().value);
              }
            } catch {
              continue;
            }
          }
          addLocation(entry, addresses.get(key));
        }
      }
      await Promise.all(Array.from({length: Math.min(4, entries.size)}, worker));
      if (signal.aborted) return;
      for (const notice of notices) notice.located = true;
      const count = [...addresses.values()].filter(Boolean).length;
      frame.hidden = hint.hidden = !count;
      status.textContent = count ? `${count} adresse${count > 1 ? 's' : ''} localisée${count > 1 ? 's' : ''} parmi les résultats affichés.`
        : 'Aucune adresse localisée parmi les résultats affichés.';
      if (focusedNotice) navigation.refresh();
      else navigation.reset();
      if (pendingNotice?.located) focusNotice(pendingNotice);
      else if (selected) select(selected);
    });
  }

  return {reset, add};
}
