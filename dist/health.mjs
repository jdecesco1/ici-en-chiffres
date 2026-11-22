const origin = 'https://odisse.santepubliquefrance.fr';
const diseases = {
  flu: {
    dataset: 'grippe-passages-urgences-et-actes-sos-medecin_reg',
    field: 'taux_passages_grippe_sau', age: 'Tous âges', label: 'Grippe ou syndrome grippal · tous âges'
  },
  bronchiolitis: {
    dataset: 'bronchiolite-passages-aux-urgences-et-actes-sos-medecins-region',
    field: 'taux_passages_bronchio_sau', age: '0 an', label: 'Bronchiolite · enfants de moins d’un an'
  },
  covid: {
    dataset: 'covid-19-passages-aux-urgences-et-actes-sos-medecins-region',
    field: 'taux_passages_covid_sau', age: 'Tous âges', label: 'Suspicion de COVID-19 · tous âges'
  }
};
const overseas = {'01': 'Guadeloupe', '02': 'Martinique', '03': 'Guyane', '04': 'La Réunion', '06': 'Mayotte'};
const percent = new Intl.NumberFormat('fr-FR', {style: 'percent', maximumFractionDigits: 2});
const signed = new Intl.NumberFormat('fr-FR', {signDisplay: 'exceptZero', maximumFractionDigits: 2});
const dateFormat = new Intl.DateTimeFormat('fr-FR', {dateStyle: 'medium', timeZone: 'UTC'});
const weekMs = 7 * 86400000;

async function getJson(url, signals = []) {
  const response = await fetch(url, {signal: AbortSignal.any([...signals, AbortSignal.timeout(12000)])});
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export async function surveillance(disease, signal) {
  const {dataset, field, age} = diseases[disease];
  const url = new URL(`${origin}/api/explore/v2.1/catalog/datasets/${dataset}/records`);
  url.search = new URLSearchParams({
    select: `region,date_complet,${field}`,
    where: `sursaud_cl_age_gene = '${age}'`,
    order_by: 'date_complet desc, region asc',
    limit: 100
  });
  const {results} = await getJson(url, signal ? [signal] : []);
  const monday = results[0]?.date_complet;
  const start = Date.parse(monday);
  if (!Number.isFinite(start)) return {values: new Map(), previous: new Map()};
  const previous = new Date(start - weekMs).toISOString().slice(0, 10);
  const weekly = date => new Map(results.filter(row => row.date_complet === date && Number.isFinite(row[field]))
    .map(row => [row.region, row[field] / 100000]));
  return {values: weekly(monday), previous: weekly(previous), start};
}

const polygons = ({geometry}) => geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;

function insideRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[i];
    const [c, d] = ring[j];
    if ((b > y) !== (d > y) && x < (c - a) * (y - b) / (d - b) + a) inside = !inside;
  }
  return inside;
}

function fit(features, [left, top, width, height], latitude) {
  const factor = Math.cos(latitude * Math.PI / 180);
  const points = features.flatMap(feature => polygons(feature).flat(2));
  const xs = points.map(([x]) => x * factor);
  const ys = points.map(([, y]) => y);
  const minX = Math.min(...xs);
  const maxY = Math.max(...ys);
  const extentX = Math.max(...xs) - minX;
  const extentY = maxY - Math.min(...ys);
  const scale = Math.min(width / extentX, height / extentY);
  return ([x, y]) => [
    left + (width - extentX * scale) / 2 + (x * factor - minX) * scale,
    top + (height - extentY * scale) / 2 + (maxY - y) * scale
  ].map(n => n.toFixed(2)).join(',');
}

function shape(tag, attrs) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function color(value, ceiling) {
  if (value === undefined) return '#c6ccca';
  const ratio = Math.min(1, value / ceiling);
  return `rgb(${[229, 247, 243].map((channel, i) => Math.round(channel + ([20, 91, 82][i] - channel) * ratio)).join(',')})`;
}

export function initHealthMap(initialCenter) {
  const byId = id => document.getElementById(id);
  const disease = byId('health-disease');
  const region = byId('health-region');
  const svg = byId('health-map');
  const detail = byId('health-detail');
  const period = byId('health-period');
  const legend = byId('health-legend');
  const paths = new Map();
  let features = [];
  let center = initialCenter;
  let data;
  let error = '';
  let pending;

  function render() {
    const code = region.value;
    const value = data?.values.get(code);
    const previous = data?.previous.get(code);
    const ceiling = Math.max(.001, ...(data?.values.values() || []));
    legend.hidden = !data?.values.size;
    byId('health-scale-max').textContent = percent.format(ceiling);
    for (const [key, path] of paths) {
      path.setAttribute('fill', color(data?.values.get(key), ceiling));
      path.classList.toggle('selected', key === code);
    }
    period.textContent = data?.start
      ? `Du ${dateFormat.format(data.start)} au ${dateFormat.format(data.start + weekMs - 86400000)}`
      : '';
    detail.replaceChildren();
    const lines = error ? [error] : !data ? ['Chargement des données Odissé…'] : [
      region.selectedOptions[0]?.textContent || 'Région non déterminée',
      diseases[disease.value].label,
      value === undefined ? 'Non communiqué' : percent.format(value),
      value === undefined ? '' : 'Des passages aux urgences avec diagnostic renseigné.',
      Number.isFinite(value) && Number.isFinite(previous)
        ? `${signed.format((value - previous) * 100)} point(s) par rapport à la semaine précédente`
        : value === undefined ? '' : 'Comparaison non communiquée'
    ];
    lines.forEach((line, index) => {
      if (!line) return;
      const node = document.createElement(index === 0 && data && !error ? 'h3' : 'p');
      if (index === 2 && value !== undefined) node.className = 'health-value';
      node.textContent = line;
      detail.append(node);
    });
  }

  function locate(position) {
    center = position;
    const point = [position.lon, position.lat];
    const match = features.find(feature => polygons(feature).some(([shell, ...holes]) =>
      insideRing(point, shell) && !holes.some(hole => insideRing(point, hole))));
    region.value = match?.properties.code || '';
    render();
    return match?.properties.nom;
  }

  function addRegion(feature, project) {
    const {code, nom} = feature.properties;
    const d = polygons(feature).flatMap(polygon =>
      polygon.map(ring => 'M' + ring.map(project).join('L') + 'Z')).join('');
    const path = shape('path', {d});
    const title = shape('title', {});
    title.textContent = nom;
    path.append(title);
    path.addEventListener('click', () => { region.value = code; render(); });
    svg.append(path);
    paths.set(code, path);
  }

  const boundaries = getJson('./regions.json').then(collection => {
    features = collection.features.filter(({properties: {code}}) => code in overseas || /^\d{2}$/.test(code));
    const mainland = features.filter(({properties: {code}}) => !(code in overseas));
    const projection = fit(mainland, [8, 5, 424, 315], 46.5);
    mainland.forEach(feature => addRegion(feature, projection));
    Object.entries(overseas).sort((a, b) => a[0].localeCompare(b[0])).forEach(([code, label], i) => {
      const feature = features.find(item => item.properties.code === code);
      if (!feature) return;
      const left = i * 88;
      svg.append(shape('rect', {x: left + 4, y: 328, width: 80, height: 66, rx: 5, fill: '#e0edea'}));
      addRegion(feature, fit([feature], [left + 14, 332, 60, 42], polygons(feature)[0][0][0][1]));
      const labelNode = shape('text', {x: left + 44, y: 387, 'text-anchor': 'middle'});
      labelNode.textContent = label;
      svg.append(labelNode);
    });
    region.replaceChildren(new Option('Choisir une région', ''));
    features.map(feature => feature.properties)
      .sort((a, b) => a.nom.localeCompare(b.nom, 'fr'))
      .forEach(({code, nom}) => region.add(new Option(nom, code)));
    region.disabled = false;
    locate(center);
  });
  boundaries.catch(() => {});

  async function update() {
    pending?.abort();
    const request = new AbortController();
    pending = request;
    data = undefined;
    error = '';
    const key = disease.value;
    byId('health-source').href = `${origin}/explore/assets/${diseases[key].dataset}/`;
    render();
    try {
      const [, current] = await Promise.all([boundaries, surveillance(key, request.signal)]);
      if (request.signal.aborted) return;
      data = current;
    } catch {
      if (request.signal.aborted) return;
      error = 'Données de surveillance temporairement indisponibles.';
    }
    render();
  }

  region.addEventListener('change', render);
  disease.addEventListener('change', update);
  update();
  return async (position, signal) => {
    await boundaries;
    if (!signal.aborted) return locate(position);
  };
}
