import {departmentCode} from './violences.mjs';

const hubeau = 'https://hubeau.eaufrance.fr/api/v1/qualite_eau_potable/';
const priceApi = 'https://apidf-preprod.cerema.fr/indicateurs/dv3f/prix/annuel';
const day = new Intl.DateTimeFormat('fr-FR', {dateStyle: 'long', timeZone: 'Europe/Paris'});
const integer = new Intl.NumberFormat('fr-FR');
const euros = new Intl.NumberFormat('fr-FR', {style: 'currency', currency: 'EUR', maximumFractionDigits: 0});
const locationPrompt = 'Recherchez une commune ou utilisez votre position.';

async function json(endpoint, params, signal) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams(params);
  const response = await fetch(url, {signal: AbortSignal.any([signal, AbortSignal.timeout(16000)])});
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function node(tag, text, className) {
  const item = document.createElement(tag);
  if (text != null) item.textContent = text;
  if (className) item.className = className;
  return item;
}

export function initWater() {
  const location = document.getElementById('water-place');
  const controls = document.getElementById('water-controls');
  const select = document.getElementById('water-network');
  const status = document.getElementById('water-status');
  const result = document.getElementById('water-result');
  let communeRequest;
  let sampleRequest;
  let activeCode;
  let activeName;
  let networks;

  select.onchange = async () => {
    sampleRequest?.abort();
    result.hidden = true;
    const network = networks?.get(select.value);
    if (!network) {
      status.textContent = 'Choisissez un réseau pour consulter son dernier contrôle.';
      return;
    }
    sampleRequest = new AbortController();
    const {signal} = sampleRequest;
    status.textContent = 'Chargement du dernier contrôle…';
    try {
      const {data} = await json(hubeau + 'resultats_dis', {
        code_reseau: network.code_reseau, size: 1, sort: 'desc',
        fields: 'date_prelevement,nom_commune,nom_distributeur,conclusion_conformite_prelevement'
      }, signal);
      if (signal.aborted) return;
      const sample = data[0];
      if (!sample) {
        status.textContent = 'Aucun contrôle publié pour ce réseau.';
        return;
      }
      const date = new Date(sample.date_prelevement);
      result.replaceChildren(node('h3', network.nom_reseau || 'Dernier contrôle publié'));
      if (sample.date_prelevement && Number.isFinite(date.getTime())) {
        result.append(node('p', `Prélèvement du ${day.format(date)}`, 'health-period'));
      }
      result.append(node('p', sample.conclusion_conformite_prelevement || 'Conclusion officielle non communiquée.'));
      if (sample.nom_commune && sample.nom_commune.toLocaleLowerCase('fr-FR') !== activeName?.toLocaleLowerCase('fr-FR')) {
        result.append(node('p', `Commune du prélèvement · ${sample.nom_commune}`, 'health-period'));
      }
      if (sample.nom_distributeur) {
        result.append(node('p', `Distributeur · ${sample.nom_distributeur}`, 'health-period'));
      }
      result.hidden = false;
      status.textContent = '';
    } catch {
      if (!signal.aborted) status.textContent = 'Le dernier contrôle est momentanément indisponible.';
    } finally {
      if (sampleRequest?.signal === signal) sampleRequest = undefined;
    }
  };

  return async ({code, name}) => {
    if (code && code === activeCode) {
      if (networks?.size && result.hidden && select.value && !sampleRequest) {
        select.onchange();
      }
      return;
    }
    communeRequest?.abort();
    sampleRequest?.abort();
    activeCode = code;
    activeName = name;
    networks = undefined;
    location.textContent = name || '';
    controls.hidden = true;
    result.hidden = true;
    if (!departmentCode(code)) {
      status.textContent = locationPrompt;
      return;
    }
    communeRequest = new AbortController();
    const {signal} = communeRequest;
    status.textContent = 'Recherche des réseaux de distribution…';
    try {
      const {data} = await json(hubeau + 'communes_udi', {code_commune: code, sort: 'desc', size: 500}, signal);
      if (signal.aborted) return;
      networks = new Map();
      for (const row of data) {
        if (row.annee !== data[0].annee || !row.code_reseau) continue;
        const previous = networks.get(row.code_reseau);
        if (previous) {
          if (row.nom_quartier) previous.quarters.add(row.nom_quartier);
        } else {
          networks.set(row.code_reseau, {...row, quarters: new Set(row.nom_quartier ? [row.nom_quartier] : [])});
        }
      }
      if (!networks.size) {
        status.textContent = 'Aucun réseau de distribution publié pour cette commune.';
        return;
      }
      select.replaceChildren(new Option('Choisir un réseau', ''));
      for (const network of networks.values()) {
        const label = network.nom_reseau || network.code_reseau;
        const quarters = [...network.quarters].filter(quarter => quarter !== label);
        select.add(new Option(quarters.length ? `${label} · ${quarters.join(', ')}` : label, network.code_reseau));
      }
      controls.hidden = networks.size === 1;
      if (networks.size === 1) select.value = networks.keys().next().value;
      select.onchange();
    } catch {
      if (!signal.aborted) {
        activeCode = undefined;
        status.textContent = 'Les données Hub’Eau sont momentanément indisponibles.';
      }
    }
  };
}

function comparisonCard(label, type, local, department, communeName, departmentName) {
  const card = node('article', null, 'insee-comparison');
  card.append(node('h3', label), node('p', 'Prix médian au m²', 'insee-meta'));
  const pair = node('dl', null, 'insee-pair');
  for (const [name, source] of [[communeName, local], [departmentName, department]]) {
    const price = source?.[`pxm2_median_cod${type}`];
    const sales = source?.[`nbtrans_cod${type}`];
    const row = node('div');
    const reading = node('dd');
    reading.append(node('span', Number.isFinite(price) ? `${euros.format(price)} / m²` : 'Non communiqué', 'property-price'));
    if (Number.isFinite(sales)) {
      reading.append(node('p', `${integer.format(sales)} ${sales === 1 ? 'vente' : 'ventes'}`, 'insee-meta'));
    }
    row.append(node('dt', name), reading);
    pair.append(row);
  }
  card.append(pair);
  return card;
}

export function initProperty() {
  const location = document.getElementById('property-place');
  const status = document.getElementById('property-status');
  const prices = document.getElementById('property-prices');
  let request;
  let activeCode;

  return async ({code, name}) => {
    if (code && code === activeCode) return;
    request?.abort();
    activeCode = code;
    prices.hidden = true;
    location.textContent = name || '';
    const department = departmentCode(code);
    if (!department) {
      status.textContent = locationPrompt;
      return;
    }
    request = new AbortController();
    const {signal} = request;
    status.textContent = 'Chargement des prix de vente…';
    const params = {ordering: '-annee', page_size: 5};
    const [local, reference] = await Promise.allSettled([
      json(priceApi, {...params, code, echelle: 'communes'}, signal),
      json(priceApi, {...params, code: department, echelle: 'departements'}, signal)
    ]);
    if (signal.aborted) return;
    const localRow = local.value?.results?.[0];
    const referenceRows = reference.value?.results || [];
    const year = localRow?.annee ?? referenceRows[0]?.annee;
    if (!year) {
      activeCode = undefined;
      status.textContent = local.status === 'rejected' || reference.status === 'rejected'
        ? 'Les données du Cerema sont momentanément indisponibles.'
        : 'Le Cerema ne publie pas d’indicateur pour ce territoire.';
      return;
    }
    const departmentRow = referenceRows.find(row => row.annee === year);
    const communeName = name || localRow?.libelle || code;
    const departmentName = departmentRow?.libelle || `Département ${department}`;
    location.textContent = `${communeName} · Ventes en ${year}`;
    if (local.status === 'rejected') {
      status.textContent = 'Les chiffres communaux sont momentanément indisponibles.';
      activeCode = undefined;
    } else if (reference.status === 'rejected') {
      status.textContent = 'Le repère départemental est momentanément indisponible.';
      activeCode = undefined;
    } else {
      status.textContent = localRow ? '' : 'Chiffres communaux non communiqués pour cette année.';
    }
    prices.replaceChildren(
      comparisonCard('Maisons', '111', localRow, departmentRow, communeName, departmentName),
      comparisonCard('Appartements', '121', localRow, departmentRow, communeName, departmentName)
    );
    prices.hidden = false;
  };
}
