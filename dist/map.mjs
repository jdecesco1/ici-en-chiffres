const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function initMapNavigation(svg, draw) {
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
    resetButton.setAttribute('aria-disabled', String(zoom === 1));
    if (draw) draw(view);
    else svg.setAttribute('viewBox', `${view.x} ${view.y} ${w} ${h}`);
  }

  function zoomBy(factor, from = [.5, .5], to = from) {
    const zoom = clamp(view.zoom * factor, 1, maxZoom);
    update(view.x + width * (from[0] / view.zoom - to[0] / zoom),
      view.y + height * (from[1] / view.zoom - to[1] / zoom), zoom);
  }

  function reset() {
    update(0, 0, 1);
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
  resetButton.onclick = () => { if (view.zoom > 1) reset(); };
  svg.addEventListener('keydown', event => {
    if (event.target !== svg) return;
    switch (event.key) {
      case '+':
      case '=': zoomBy(1.5); break;
      case '-': zoomBy(1 / 1.5); break;
      case 'Home': reset(); break;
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
  return {reset, zoomBy};
}
