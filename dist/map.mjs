const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const locationListeners = new Set();
let userPosition;

export function setUserPosition(position) {
  userPosition = position;
  for (const listener of locationListeners) listener();
}

export const getUserPosition = () => userPosition;

export function initUserLocation(svg, redraw) {
  const marker = document.createElementNS(svg.namespaceURI, 'circle');
  marker.setAttribute('class', 'user-location-marker');
  marker.setAttribute('visibility', 'hidden');
  marker.setAttribute('aria-hidden', 'true');
  const legend = document.createElement('p');
  legend.className = 'user-location-legend';
  legend.hidden = true;
  legend.textContent = 'Votre position';
  svg.parentElement.after(legend);
  locationListeners.add(redraw);

  return project => {
    const point = userPosition && project?.(userPosition);
    marker.setAttribute('visibility', point ? 'visible' : 'hidden');
    legend.hidden = !point;
    if (!point) return;
    marker.setAttribute('cx', point[0]);
    marker.setAttribute('cy', point[1]);
    if (svg.lastElementChild !== marker) svg.append(marker);
  };
}

export function mercator({lat, lon}) {
  const radians = clamp(lat, -85, 85) * Math.PI / 180;
  return {x: (lon + 180) / 360, y: (1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2};
}

export function drawOsmTiles(tiles, {width, height, center, pixelsPerWorld, centerX, centerY}) {
  const zoom = clamp(Math.round(Math.log2(pixelsPerWorld / 256)), 0, 18);
  const limit = 2 ** zoom;
  const size = 256 * limit;
  const scale = pixelsPerWorld / size;
  const left = center.x * size - centerX / scale;
  const top = center.y * size - centerY / scale;
  const previousTiles = new Map([...tiles.children].map(tile => [tile.dataset.key, tile]));
  for (let x = Math.floor(left / 256); x * 256 < left + width / scale; x++) {
    for (let y = Math.max(0, Math.floor(top / 256)); y < limit && y * 256 < top + height / scale; y++) {
      const key = `${zoom}/${x}/${y}`;
      let tile = previousTiles.get(key);
      previousTiles.delete(key);
      if (!tile) {
        const column = (x % limit + limit) % limit;
        tile = document.createElementNS('http://www.w3.org/2000/svg', 'image');
        tile.setAttribute('href', `https://tile.openstreetmap.org/${zoom}/${column}/${y}.png`);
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
}

export function initMapNavigation(svg, draw, {isFocused = () => false, clearFocus} = {}) {
  const {width, height} = svg.viewBox.baseVal;
  const maxZoom = 8;
  const controls = svg.parentElement.querySelector('.map-controls');
  const [zoomIn, zoomOut, resetButton] = controls.querySelectorAll('button');
  const pointers = new Map();
  let view = {x: 0, y: 0, zoom: 1};
  let dragged = false;
  let suppressClickUntil = 0;

  function update(x, y, zoom) {
    const w = width / zoom;
    const h = height / zoom;
    view = {x: clamp(x, 0, width - w), y: clamp(y, 0, height - h), zoom};
    zoomIn.setAttribute('aria-disabled', String(zoom === maxZoom));
    zoomOut.setAttribute('aria-disabled', String(zoom === 1));
    resetButton.setAttribute('aria-disabled', String(zoom === 1 && !isFocused()));
    if (draw) draw(view);
    else {
      svg.setAttribute('viewBox', `${view.x} ${view.y} ${w} ${h}`);
      svg.style.setProperty('--map-zoom', zoom);
    }
  }

  function zoomBy(factor, from = [.5, .5], to = from) {
    const zoom = clamp(view.zoom * factor, 1, maxZoom);
    update(view.x + width * (from[0] / view.zoom - to[0] / zoom),
      view.y + height * (from[1] / view.zoom - to[1] / zoom), zoom);
  }

  function reset() {
    update(0, 0, 1);
  }

  function resetOverview() {
    clearFocus?.();
    reset();
  }

  function point({clientX, clientY}) {
    const bounds = svg.getBoundingClientRect();
    return [(clientX - bounds.left) / bounds.width, (clientY - bounds.top) / bounds.height];
  }

  function gesture() {
    const [first, second] = pointers.values();
    if (!second) return {center: point(first), distance: 1};
    return {
      center: point({clientX: (first.clientX + second.clientX) / 2, clientY: (first.clientY + second.clientY) / 2}),
      distance: Math.max(1, Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY))
    };
  }

  function startDrag() {
    dragged = true;
    svg.classList.add('dragging');
    for (const id of pointers.keys()) svg.setPointerCapture(id);
  }

  zoomIn.onclick = () => { if (view.zoom < maxZoom) zoomBy(1.5); };
  zoomOut.onclick = () => { if (view.zoom > 1) zoomBy(1 / 1.5); };
  resetButton.onclick = () => { if (view.zoom > 1 || isFocused()) resetOverview(); };
  svg.addEventListener('keydown', event => {
    if (event.target !== svg) return;
    switch (event.key) {
      case '+':
      case '=': zoomBy(1.5); break;
      case '-': zoomBy(1 / 1.5); break;
      case 'Home': resetOverview(); break;
      case 'ArrowLeft': update(view.x - width / view.zoom / 8, view.y, view.zoom); break;
      case 'ArrowRight': update(view.x + width / view.zoom / 8, view.y, view.zoom); break;
      case 'ArrowUp': update(view.x, view.y - height / view.zoom / 8, view.zoom); break;
      case 'ArrowDown': update(view.x, view.y + height / view.zoom / 8, view.zoom); break;
      default: return;
    }
    event.preventDefault();
  });
  svg.addEventListener('wheel', event => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1);
    zoomBy(Math.exp(-clamp(delta, -200, 200) * .004), point(event));
  }, {passive: false});
  svg.addEventListener('dblclick', event => zoomBy(1.5, point(event)));

  svg.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointers.size === 2) return;
    if (!pointers.size) {
      dragged = false;
      suppressClickUntil = 0;
    }
    pointers.set(event.pointerId, event);
    if (pointers.size === 2) startDrag();
  });
  svg.addEventListener('pointermove', event => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    if (!dragged) {
      if (Math.hypot(event.clientX - previous.clientX, event.clientY - previous.clientY) < 5) return;
      startDrag();
    }
    const before = gesture();
    pointers.set(event.pointerId, event);
    const after = gesture();
    zoomBy(after.distance / before.distance, before.center, after.center);
  });
  function endPointer(event) {
    if (!pointers.delete(event.pointerId) || pointers.size) return;
    if (dragged) suppressClickUntil = performance.now() + 300;
    svg.classList.remove('dragging');
  }
  window.addEventListener('pointerup', endPointer);
  window.addEventListener('pointercancel', endPointer);
  svg.addEventListener('pointerleave', event => {
    if (!dragged) endPointer(event);
  });
  svg.addEventListener('lostpointercapture', endPointer);
  svg.addEventListener('click', event => {
    if (event.detail && (dragged && pointers.size || performance.now() < suppressClickUntil)) {
      event.stopImmediatePropagation();
    }
  }, true);

  if (window.matchMedia('(pointer: coarse)').matches) {
    svg.parentElement.classList.add('map-touch');
    const toggle = controls.querySelector('.map-touch-toggle');
    toggle.hidden = false;
    toggle.onclick = () => {
      const active = svg.classList.toggle('map-gestures');
      toggle.setAttribute('aria-pressed', String(active));
      toggle.textContent = active ? 'Terminer' : 'Déplacer la carte';
    };
  }
  if (!draw) reset();
  return {reset, zoomBy, refresh: () => update(view.x, view.y, view.zoom)};
}
