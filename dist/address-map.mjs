import {shape} from './health.mjs';
import {drawOsmTiles, initMapNavigation, mercator} from './map.mjs';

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

export function initAddressMap(prefix, subject) {
  const byId = suffix => document.getElementById(`${prefix}-${suffix}`);
  const section = byId('map-section');
  const svg = byId('map');
  const frame = svg.parentElement;
  const status = byId('map-status');
  const hint = byId('map-hint');
  const detail = byId('map-detail');
  const {width, height} = svg.viewBox.baseVal;
  const locations = new Map();
  const markers = new Map();
  const addresses = new Map();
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
    const list = document.createElement('ul');
    for (const notice of point.notices) {
      const entry = document.createElement('li');
      entry.append(noticeLink(notice));
      list.append(entry);
    }
    detail.replaceChildren(heading, list);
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
    const extent = focusedNotice ? [...focusedNotice.points] : points;
    const anchor = extent[0];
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
    drawOsmTiles(svg.firstElementChild, {width, height, center, pixelsPerWorld, centerX, centerY});
    for (const point of points) {
      let marker = markers.get(point);
      if (!marker) {
        marker = shape('circle', {r: 9, class: 'address-marker', role: 'button', 'aria-pressed': 'false'});
        marker.onclick = () => select(point);
        marker.onkeydown = event => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          select(point);
        };
        marker.append(shape('title', {}));
        markers.set(point, marker);
        svg.lastElementChild.append(marker);
      }
      const label = [...point.labels].join(' · ');
      const highlighted = String(point === selected || Boolean(focusedNotice?.points.has(point)));
      if (marker.getAttribute('aria-pressed') !== highlighted) {
        marker.setAttribute('aria-pressed', highlighted);
        if (highlighted === 'true' && document.activeElement !== marker) svg.lastElementChild.append(marker);
      }
      marker.setAttribute('aria-label', label);
      marker.firstElementChild.textContent = label;
      const x = centerX + wrap(point.x - center.x) * pixelsPerWorld;
      const y = centerY + (point.y - center.y) * pixelsPerWorld;
      marker.setAttribute('cx', x);
      marker.setAttribute('cy', y);
      const visible = x >= 0 && x <= width && y >= 0 && y <= height;
      marker.setAttribute('visibility', visible ? 'visible' : 'hidden');
      marker.setAttribute('tabindex', visible ? 0 : -1);
    }
  }

  function reset() {
    request?.abort();
    request = new AbortController();
    queue = Promise.resolve();
    locations.clear();
    markers.clear();
    addresses.clear();
    svg.firstElementChild.replaceChildren();
    svg.lastElementChild.replaceChildren();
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
      const pending = entries.entries();
      async function worker() {
        for (const [key, entry] of pending) {
          if (signal.aborted) return;
          if (!addresses.has(key)) {
            try {
              const result = await locate(entry.address, signal);
              if (signal.aborted) return;
              addresses.set(key, result);
            } catch {
              continue;
            }
          }
          const result = addresses.get(key);
          if (!result) continue;
          const position = `${result.x}/${result.y}`;
          if (!locations.has(position)) locations.set(position, {...result, labels: new Set(), notices: new Set()});
          const point = locations.get(position);
          point.labels.add(entry.address.label);
          for (const notice of entry.notices) {
            point.notices.add(notice);
            notice.points.add(point);
          }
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
