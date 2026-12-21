import {fetchIncidence} from './incidence.mjs';
import {initMapNavigation, initUserLocation} from './map.mjs';
import {snapshots} from './runtime.mjs';

const origin = 'https://odisse.santepubliquefrance.fr';
const diseases = {
  flu: {
    name: 'Grippe', color: '#146454',
    dataset: 'grippe-passages-urgences-et-actes-sos-medecin_reg',
    field: 'taux_passages_grippe_sau', age: 'Tous âges', label: 'Grippe ou syndrome grippal · tous âges'
  },
  bronchiolitis: {
    name: 'Bronchiolite', color: '#854411',
    dataset: 'bronchiolite-passages-aux-urgences-et-actes-sos-medecins-region',
    field: 'taux_passages_bronchio_sau', age: '0 an', label: 'Bronchiolite · enfants de moins d’un an'
  },
  covid: {
    name: 'COVID-19', color: '#334e9b',
    dataset: 'covid-19-passages-aux-urgences-et-actes-sos-medecins-region',
    field: 'taux_passages_covid_sau', age: 'Tous âges', label: 'Suspicion de COVID-19 · tous âges'
  }
};
const overseas = {'01': 'Guadeloupe', '02': 'Martinique', '03': 'Guyane', '04': 'La Réunion', '06': 'Mayotte'};
const percent = new Intl.NumberFormat('fr-FR', {style: 'percent', maximumFractionDigits: 2});
const number = new Intl.NumberFormat('fr-FR', {maximumFractionDigits: 2});
const signed = new Intl.NumberFormat('fr-FR', {signDisplay: 'exceptZero', maximumFractionDigits: 2});
const dateFormat = new Intl.DateTimeFormat('fr-FR', {dateStyle: 'medium', timeZone: 'UTC'});
const shortDate = new Intl.DateTimeFormat('fr-FR', {day: 'numeric', month: 'short', timeZone: 'UTC'});
const weekMs = 7 * 86400000;
const periodLabel = start => `Du ${dateFormat.format(start)} au ${dateFormat.format(start + weekMs - 86400000)}`;

async function getJson(url, signals = []) {
  const response = await fetch(url, {signal: AbortSignal.any([...signals, AbortSignal.timeout(12000)])});
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export async function surveillance(disease, signal) {
  const results = snapshots
    ? (await getJson(snapshots + 'respiratory.json', signal ? [signal] : []))[disease]
    : await fetchSurveillance(disease, signal);
  const start = Date.parse(results[0]?.date);
  const weeks = Number.isFinite(start) ? Array.from({length: 4}, (_, index) => {
    const time = start - (3 - index) * weekMs;
    const date = new Date(time).toISOString().slice(0, 10);
    const values = new Map(results.filter(row => row.date === date && Number.isFinite(row.share))
      .map(row => [row.region, row.share]));
    return {time, values};
  }) : [];
  return {start, weeks, values: weeks[3]?.values ?? new Map(), previous: weeks[2]?.values ?? new Map()};
}

async function fetchSurveillance(disease, signal) {
  const {dataset, field, age} = diseases[disease];
  const url = new URL(`${origin}/api/explore/v2.1/catalog/datasets/${dataset}/records`);
  url.search = new URLSearchParams({
    select: `region,date_complet,${field}`,
    where: `sursaud_cl_age_gene = '${age}'`,
    order_by: 'date_complet desc, region asc',
    limit: 100
  });
  const {results} = await getJson(url, signal ? [signal] : []);
  return results.map(row => ({date: row.date_complet, region: row.region, share: Number.isFinite(row[field]) ? row[field] / 100000 : null}));
}

export const polygons = ({geometry}) => geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;

function insideRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[i];
    const [c, d] = ring[j];
    if ((b > y) !== (d > y) && x < (c - a) * (y - b) / (d - b) + a) inside = !inside;
  }
  return inside;
}

function containsPoint(feature, point) {
  return polygons(feature).some(([shell, ...holes]) =>
    insideRing(point, shell) && !holes.some(hole => insideRing(point, hole)));
}

export function initBoundaryUserLocation(svg, projections) {
  const drawUserLocation = initUserLocation(svg, draw);
  function draw() {
    drawUserLocation(({lat, lon}) => {
      const point = [lon, lat];
      for (const [feature, project] of projections) {
        if (containsPoint(feature, point)) return project(point);
      }
    });
  }
  return draw;
}

export function fit(features, [left, top, width, height], latitude) {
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
  ].map(n => n.toFixed(2));
}

export function shape(tag, attrs) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

export function color(value, ceiling) {
  if (value === undefined) return '#c6ccca';
  const ratio = Math.min(1, value / ceiling);
  return `rgb(${[229, 247, 243].map((channel, i) => Math.round(channel + ([20, 91, 82][i] - channel) * ratio)).join(',')})`;
}

function drawTrend(card, weeks, region, color) {
  const points = weeks.map(week => ({time: week.time, value: week.values.get(region)}));
  const max = Math.max(.001, ...points.map(point => point.value ?? 0));
  const ceiling = Math.ceil(max * 1000) / 1000;
  const chart = shape('svg', {viewBox: '0 0 300 120', 'aria-hidden': 'true'});
  for (const fraction of [0, .5, 1]) {
    const y = 106 - 90 * fraction;
    chart.append(shape('line', {x1: 48, x2: 276, y1: y, y2: y, stroke: '#c9d9d0'}));
    const tick = shape('text', {x: 44, y: y + 4, 'text-anchor': 'end'});
    tick.textContent = percent.format(ceiling * fraction);
    chart.append(tick);
  }
  let path = '';
  let previousKnown = false;
  const dots = [];
  const labels = document.createElement('ol');
  labels.className = 'trend-weeks';
  points.forEach(({time, value}, index) => {
    const item = document.createElement('li');
    const date = document.createElement('span');
    date.textContent = shortDate.format(time);
    const amount = document.createElement('strong');
    amount.textContent = value === undefined ? 'Non communiqué' : percent.format(value);
    item.append(date, amount);
    labels.append(item);
    if (value !== undefined) {
      const x = 48 + index * 76;
      const y = 106 - 90 * value / ceiling;
      path += `${previousKnown ? 'L' : 'M'}${x},${y}`;
      dots.push(shape('circle', {cx: x, cy: y, r: 4, fill: color}));
    }
    previousKnown = value !== undefined;
  });
  chart.append(shape('path', {d: path, fill: 'none', stroke: color, 'stroke-width': 3}), ...dots);
  card.append(chart, labels);
}

export function initHealthMap(initialCenter) {
  const byId = id => document.getElementById(id);
  const region = byId('health-region');
  const svg = byId('health-map');
  initMapNavigation(svg);
  const detail = byId('health-detail');
  const period = byId('health-period');
  const legend = byId('health-legend');
  const incidence = byId('health-incidence');
  const incidenceDetail = byId('incidence-detail');
  const bulletin = byId('incidence-bulletin');
  let incidenceReport;
  let incidenceRequest;
  let incidenceFailed = false;
  const paths = new Map();
  const projections = new Map();
  const drawUserLocation = initBoundaryUserLocation(svg, projections);
  let features = [];
  let center = initialCenter;
  let selected = 'flu';
  const readings = new Map();
  const pending = new Set();
  const failed = new Set();
  let boundariesFailed = false;

  function render() {
    const code = region.value;
    const data = readings.get(selected);
    const error = boundariesFailed || failed.has(selected) ? 'Données de surveillance temporairement indisponibles.' : '';
    const value = data?.values.get(code);
    const previous = data?.previous.get(code);
    const ceiling = Math.max(.001, ...(data?.values.values() || []));
    legend.hidden = !data?.values.size;
    byId('health-scale-max').textContent = percent.format(ceiling);
    for (const [key, path] of paths) {
      path.setAttribute('fill', color(data?.values.get(key), ceiling));
      path.classList.toggle('selected', key === code);
      if (key === code) path.parentElement.append(path);
    }
    drawUserLocation();
    period.textContent = data?.start ? periodLabel(data.start) : '';
    detail.replaceChildren();
    const lines = error ? [error] : !data ? ['Chargement des données Odissé…'] : [
      region.selectedOptions[0]?.textContent || 'Région non déterminée',
      diseases[selected].label,
      value === undefined ? 'Non communiqué' : percent.format(value),
      value === undefined ? '' : 'Des passages aux urgences avec diagnostic renseigné.',
      Number.isFinite(value) && Number.isFinite(previous)
        ? `${signed.format((value - previous) * 100)} point(s) par rapport à la semaine précédente`
        : value === undefined ? '' : 'Comparaison non communiquée'
    ];
    lines.forEach((line, index) => {
      if (!line) return;
      const node = document.createElement('p');
      if (index === 0 && data && !error) node.className = 'health-scope';
      if (index === 2 && value !== undefined) node.className = 'health-value';
      node.textContent = line;
      detail.append(node);
    });
    renderTrends();
  }

  function locate(position) {
    center = position;
    const point = [position.lon, position.lat];
    const match = features.find(feature => containsPoint(feature, point));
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
    projections.set(feature, project);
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
  boundaries.catch(() => { boundariesFailed = true; render(); });

  function renderTrends() {
    const code = region.value;
    const cards = byId('health-charts');
    byId('health-trends-region').textContent = code
      ? region.selectedOptions[0].textContent + ' · Part des passages aux urgences · Semaines à partir des dates indiquées'
      : 'Choisissez une région pour voir les tendances.';
    cards.replaceChildren();
    if (!code) return;
    const card = document.createElement('div');
    card.className = 'trend-card';
    cards.append(card);
    const weeks = readings.get(selected)?.weeks;
    if (weeks?.length) {
      drawTrend(card, weeks, code, diseases[selected].color);
    } else {
      const message = document.createElement('p');
      message.textContent = failed.has(selected) ? 'Données temporairement indisponibles.'
        : readings.has(selected) ? 'Non communiqué' : 'Chargement…';
      card.append(message);
    }
  }

  function renderIncidence() {
    incidence.hidden = selected === 'bronchiolitis';
    if (incidence.hidden) return;
    incidenceDetail.replaceChildren();
    if (!incidenceReport) {
      incidenceDetail.textContent = incidenceFailed
        ? 'Bulletin Sentinelles temporairement indisponible.'
        : 'Chargement du bulletin Sentinelles…';
      return;
    }
    bulletin.href = incidenceReport.source;
    const period = document.createElement('p');
    period.className = 'health-period';
    period.textContent = periodLabel(incidenceReport.start);
    incidenceDetail.append(period);

    const estimate = incidenceReport.rates[selected];
    if (!estimate) {
      const message = document.createElement('p');
      message.textContent = 'Estimation non communiquée pour cette semaine.';
      incidenceDetail.append(message);
      return;
    }
    const reading = document.createElement('p');
    const value = document.createElement('strong');
    value.className = 'health-value';
    value.textContent = number.format(estimate.value);
    reading.append(value, ' cas pour 100 000 habitants');
    incidenceDetail.append(reading);
    const context = document.createElement('p');
    context.className = 'health-period';
    context.textContent = estimate.interval
      ? `Estimation provisoire · IC à 95 % de ${estimate.interval.map(number.format).join(' à ')}`
      : 'Estimation provisoire';
    incidenceDetail.append(context);
  }

  function selectIndicator(key) {
    selected = key;
    const indicator = diseases[key];
    byId('epidemies-title').textContent = indicator.name;
    byId('health-source').href = `${origin}/explore/assets/${indicator.dataset}/`;
    if (!readings.has(key) && !pending.has(key)) {
      failed.delete(key);
      pending.add(key);
      surveillance(key).then(data => readings.set(key, data)).catch(() => failed.add(key)).finally(() => {
        pending.delete(key);
        if (selected === key) render();
      });
    }
    if (key !== 'bronchiolitis' && !incidenceReport && !incidenceRequest) {
      incidenceFailed = false;
      incidenceRequest = fetchIncidence()
        .then(report => { incidenceReport = report; })
        .catch(() => { incidenceFailed = true; })
        .finally(() => {
          incidenceRequest = undefined;
          renderIncidence();
        });
    }
    renderIncidence();
    render();
  }

  region.addEventListener('change', render);
  return {
    selectIndicator,
    async locate(position, signal) {
      await boundaries;
      if (!signal.aborted) return locate(position);
    }
  };
}
