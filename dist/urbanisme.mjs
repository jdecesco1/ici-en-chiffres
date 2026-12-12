import {clean, getJson, initAddressMap, mapAddress} from './address-map.mjs';

const api = 'https://data.statistiques.developpement-durable.gouv.fr/dido/api/v1/';
const dataset = '6513f0189d7d312c80ec5b5b';
const sources = [
  {rid: '8b35affb-55fc-4c1f-915b-7750f974446a', key: 'DAU', label: 'logements', columns: ['NB_LGT_TOT_CREES', 'NB_LGT_DEMOLIS', 'I_PISCINE', 'I_GARAGE', 'I_VERANDA', 'I_ABRI_JARDIN']},
  {rid: 'f8f0700f-806c-40a7-83b1-f21cf507e7c4', key: 'DAU', label: 'locaux non résidentiels', columns: []},
  {rid: '96883f50-538b-41f9-a059-c6eb97e6a23a', key: 'PA', label: 'aménagement', columns: []},
  {rid: '1a9a2f0c-56fe-4e69-84a7-fbbda2121f02', key: 'PD', label: 'démolition', columns: []}
];
const auth = 'DATE_REELLE_AUTORISATION';
const opening = 'DATE_REELLE_DOC';
const completion = 'DATE_REELLE_DAACT';
const types = {PC: 'Permis de construire', DP: 'Déclaration préalable', PA: 'Permis d’aménager', PD: 'Permis de démolir'};
const states = {2: 'Autorisation accordée', 4: 'Autorisation annulée', 5: 'Chantier déclaré commencé', 6: 'Chantier déclaré terminé'};
const dates = new Intl.DateTimeFormat('fr-FR', {dateStyle: 'medium', timeZone: 'UTC'});
const months = new Intl.DateTimeFormat('fr-FR', {month: 'long', year: 'numeric', timeZone: 'UTC'});
const numbers = new Intl.NumberFormat('fr-FR');
const pageSize = 20;
const parcelColumns = Array.from({length: 25}, (_, index) => [`SEC_CADASTRE${index + 1}`, `NUM_CADASTRE${index + 1}`]);
const areas = {
  SUPERFICIE_TERRAIN: 'Superficie du terrain',
  SURF_HAB_CREEE: 'Surface de plancher créée pour l’habitation',
  SURF_LOC_CREEE: 'Surface de plancher créée pour les locaux non résidentiels',
  SURF_HAB_DEMOLIE: 'Surface de plancher démolie pour l’habitation',
  SURF_LOC_DEMOLIE: 'Surface de plancher démolie pour les locaux non résidentiels',
  EMPRISE_SOL_CREEE: 'Emprise au sol créée',
  EMPRISE_SOL_SUPPRIMEE: 'Emprise au sol supprimée'
};
const features = {
  I_EXTENSION: 'Extension', I_SURELEVATION: 'Surélévation', I_PISCINE: 'Piscine',
  I_GARAGE: 'Garage', I_VERANDA: 'Véranda', I_ABRI_JARDIN: 'Abri de jardin'
};
const projectTypes = {1: 'Construction nouvelle', 2: 'Travaux sur une construction existante'};

function permitFacts(row) {
  const facts = new Map();
  if (Object.hasOwn(projectTypes, row.NATURE_PROJET_DECLAREE)) facts.set('Nature déclarée', projectTypes[row.NATURE_PROJET_DECLAREE]);
  const work = Object.entries(features).filter(([field]) => row[field] === true).map(([, label]) => label);
  if (work.length) facts.set('Éléments déclarés', work.join(', '));
  if (Number.isFinite(Date.parse(row.DR_DEPOT))) facts.set('Date de dépôt', dates.format(new Date(row.DR_DEPOT)));
  for (const [field, label] of Object.entries(areas)) {
    const area = Number(String(row[field] ?? '').replace(/\s/g, '').replace(',', '.'));
    if (Number.isFinite(area) && area > 0) facts.set(label, `${numbers.format(area)} m²`);
  }
  if (row.NB_LGT_DEMOLIS > 0) facts.set('Logements démolis', numbers.format(row.NB_LGT_DEMOLIS));
  const parcels = new Set();
  for (const [sectionKey, numberKey] of parcelColumns) {
    const section = clean(row[sectionKey]);
    const number = clean(row[numberKey]);
    if (section && number) parcels.add(`${section} ${number}`);
  }
  if (parcels.size) facts.set('Parcelles cadastrales publiées', [...parcels].join(', '));
  return facts;
}

async function readDiDo(path, signal) {
  for (const delay of [650, 1400]) {
    try {
      return await getJson(api + path, signal, 25000);
    } catch (error) {
      if (signal.aborted || error.message !== 'HTTP 429') throw error;
      await new Promise(resolve => setTimeout(resolve, delay));
      signal.throwIfAborted();
    }
  }
  return getJson(api + path, signal, 25000);
}

async function readSource(source, millesime, commune, since, signal) {
  const {rid, key, label} = source;
  const columns = [`NUM_${key}`, `ETAT_${key}`, auth, 'DR_DEPOT', 'COMM',
    'SUPERFICIE_TERRAIN', 'EMPRISE_SOL_CREEE', 'EMPRISE_SOL_SUPPRIMEE', ...parcelColumns.flat(),
    'ADR_NUM_TER', 'ADR_LIBVOIE_TER', 'ADR_LIEUDIT_TER', 'ADR_LOCALITE_TER', 'ADR_CODPOST_TER', ...source.columns];
  if (key === 'DAU') columns.push('TYPE_DAU', 'NATURE_PROJET_DECLAREE', 'I_EXTENSION', 'I_SURELEVATION',
    'SURF_HAB_CREEE', 'SURF_LOC_CREEE', 'SURF_HAB_DEMOLIE', 'SURF_LOC_DEMOLIE');
  if (key !== 'PD') columns.push(opening, completion);
  const params = new URLSearchParams({millesime, COMM: `eq:${commune.code}`, [auth]: `gte:${since}`, columns: columns.join(',')});
  const rows = await readDiDo(`datafiles/${rid}/json?${params}`, signal);
  if (!Array.isArray(rows)) throw new Error('Données Sitadel invalides');
  return rows.map(row => {
    const number = clean(String(row[`NUM_${key}`] ?? ''));
    const type = key === 'DAU' ? row.TYPE_DAU : key;
    const street = clean(row.ADR_LIBVOIE_TER);
    const postal = clean(String(row.ADR_CODPOST_TER ?? ''));
    const extra = clean(row.ADR_LIEUDIT_TER);
    const address = street || extra ? mapAddress({number: String(row.ADR_NUM_TER ?? ''), street, extra,
      postcode: postal, town: clean(row.ADR_LOCALITE_TER) || commune.name}) : null;
    const exact = new URLSearchParams({millesime, COMM: `eq:${commune.code}`, [`NUM_${key}`]: `eq:${number}`,
      columns: columns.join(',')});
    if (key === 'DAU') exact.set('TYPE_DAU', `eq:${type}`);
    const sourceLink = {label, url: `${api}datafiles/${rid}/rows?${exact}`};
    return {number, type, status: row[`ETAT_${key}`], authorized: row[auth], opened: row[opening], completed: row[completion],
      address, homes: Number(row.NB_LGT_TOT_CREES), facts: permitFacts(row), sources: [sourceLink]};
  }).filter(row => /^[a-z\d -]+$/i.test(row.number) && Object.hasOwn(types, row.type) && /^\d{4}-\d{2}-\d{2}$/.test(row.authorized));
}

function renderDetails(permit) {
  const disclosure = document.createElement('details');
  disclosure.className = 'urbanisme-details';
  const summary = document.createElement('summary');
  summary.textContent = 'Détails et source';
  disclosure.append(summary);
  if (permit.facts.size) {
    const list = document.createElement('dl');
    for (const [label, value] of permit.facts) {
      const term = document.createElement('dt');
      term.textContent = label;
      const definition = document.createElement('dd');
      definition.textContent = value;
      list.append(term, definition);
    }
    disclosure.append(list);
  }
  for (const source of permit.sources) {
    const link = document.createElement('a');
    link.href = source.url;
    link.textContent = permit.sources.length > 1 ? `Données Sitadel · ${source.label} (JSON)` : 'Données Sitadel pour ce dossier (JSON)';
    disclosure.append(link);
  }
  const help = document.createElement('p');
  help.textContent = 'Pour consulter le dossier complet ou ses plans, indiquez ce numéro au service urbanisme de la mairie.';
  disclosure.append(help);
  return disclosure;
}

function renderPermit(permit) {
  const {number, type, status, authorized, opened, completed, address, homes} = permit;
  const item = document.createElement('li');
  item.id = `urbanisme-dossier-${type}-${number.replace(/ /g, '')}`;
  item.tabIndex = -1;
  const time = document.createElement('time');
  time.dateTime = authorized;
  time.textContent = dates.format(new Date(authorized));
  const body = document.createElement('div');
  body.className = 'permit-card';
  const title = document.createElement('strong');
  title.className = 'permit-kind';
  title.textContent = types[type];
  const state = document.createElement('p');
  state.textContent = [states[status] || 'État non renseigné', number].join(' · ');
  const location = document.createElement('p');
  location.textContent = address?.label || 'Adresse du terrain non renseignée';
  const details = document.createElement('p');
  details.textContent = [
    homes > 0 ? `${numbers.format(homes)} logement${homes > 1 ? 's' : ''} créé${homes > 1 ? 's' : ''}` : '',
    Number.isFinite(Date.parse(opened)) ? `Ouverture déclarée le ${dates.format(new Date(opened))}` : '',
    Number.isFinite(Date.parse(completed)) ? `Achèvement déclaré le ${dates.format(new Date(completed))}` : ''
  ].filter(Boolean).join(' · ');
  details.hidden = !details.textContent;
  const mapStatus = document.createElement('p');
  mapStatus.className = 'address-notice-status';
  mapStatus.setAttribute('role', 'status');
  body.append(title, state, location, details, renderDetails(permit), mapStatus);
  const actions = document.createElement('div');
  actions.className = 'address-actions';
  const showOnMap = document.createElement('button');
  showOnMap.type = 'button';
  showOnMap.textContent = 'Voir sur la carte';
  showOnMap.setAttribute('aria-label', `Voir sur la carte · ${types[type]} ${number}`);
  showOnMap.setAttribute('aria-controls', 'urbanisme-map-section');
  actions.append(showOnMap);
  item.append(time, body, actions);
  return {item, names: [`${types[type]} ${number}`], date: time.textContent, family: type, familyLabel: types[type], showOnMap, mapStatus,
    addresses: address ? [address] : [], points: new Set(), located: false};
}

export function initUrbanisme() {
  const byId = suffix => document.getElementById(`urbanisme-${suffix}`);
  const place = byId('place');
  const status = byId('status');
  const period = byId('period');
  const type = byId('type');
  const stage = byId('state');
  const list = byId('list');
  const more = byId('more');
  const retry = byId('retry');
  const map = initAddressMap('urbanisme', 'des terrains', types);
  let active;
  let permits = [];
  let visible = [];
  let displayed = 0;
  let unavailable = false;
  let currentCommune;

  function append() {
    const page = visible.slice(displayed, displayed + pageSize).map(renderPermit);
    list.append(...page.map(result => result.item));
    map.add(page);
    displayed += page.length;
    more.hidden = displayed >= visible.length;
    status.textContent = visible.length
      ? `${numbers.format(displayed)} sur ${numbers.format(visible.length)} dossier${visible.length > 1 ? 's' : ''} correspondant${visible.length > 1 ? 's' : ''}.`
      : 'Aucun dossier correspondant sur la période.';
    if (unavailable) status.textContent += ' Une partie des données Sitadel est momentanément indisponible.';
  }

  function filter() {
    displayed = 0;
    visible = permits.filter(permit => (!type.value || permit.type === type.value) &&
      (!stage.value || String(permit.status) === stage.value));
    list.replaceChildren();
    map.reset();
    append();
  }

  async function load(commune) {
    currentCommune = commune;
    active?.abort();
    active = new AbortController();
    const {signal} = active;
    list.replaceChildren();
    map.reset();
    more.hidden = retry.hidden = true;
    type.disabled = stage.disabled = true;
    period.textContent = '';
    place.textContent = commune.name || '';
    if (!/^(?:\d{5}|2[AB]\d{3})$/.test(commune.code ?? '')) {
      status.textContent = 'Choisissez une commune pour consulter les autorisations.';
      return;
    }
    status.textContent = 'Chargement des autorisations d’urbanisme…';
    try {
      const catalogue = await readDiDo(`datasets/${dataset}`, signal);
      const start = new Date();
      const month = start.getUTCMonth();
      start.setUTCFullYear(start.getUTCFullYear() - 2);
      if (start.getUTCMonth() !== month) start.setUTCDate(0);
      const since = start.toISOString().slice(0, 10);
      async function readLatest(source) {
        const file = catalogue.datafiles.find(file => file.rid === source.rid);
        const millesime = file?.millesimes?.map(version => version.millesime).sort().at(-1);
        if (!/^\d{4}-\d{2}$/.test(millesime)) throw new Error('Millésime Sitadel indisponible');
        return {millesime, permits: await readSource(source, millesime, commune, since, signal)};
      }
      const results = [];
      for (let offset = 0; offset < sources.length; offset += 2) {
        results.push(...await Promise.allSettled(sources.slice(offset, offset + 2).map(readLatest)));
        if (signal.aborted) return;
      }
      const available = results.filter(result => result.status === 'fulfilled').map(result => result.value);
      if (!available.length) throw new Error('Données Sitadel indisponibles');
      unavailable = available.length < sources.length;
      const unique = new Map();
      for (const result of available) {
        for (const permit of result.permits) {
          const key = `${permit.type}/${permit.number}`;
          const previous = unique.get(key);
          unique.set(key, previous ? {...previous,
            address: previous.address?.canLocate ? previous.address : permit.address || previous.address,
            facts: new Map([...permit.facts, ...previous.facts]),
            sources: [...previous.sources, ...permit.sources]} : permit);
        }
      }
      permits = [...unique.values()].sort((a, b) => b.authorized.localeCompare(a.authorized) || a.number.localeCompare(b.number));
      const versions = [...new Set(available.map(result => result.millesime))].sort();
      period.textContent = `Sitadel · millésime${versions.length > 1 ? 's' : ''} ${versions.map(month => months.format(new Date(month + '-01'))).join(', ')}`;
      type.disabled = stage.disabled = false;
      retry.hidden = !unavailable;
      filter();
    } catch {
      if (signal.aborted) return;
      status.textContent = 'Les données Sitadel sont momentanément indisponibles.';
      retry.hidden = false;
    }
  }

  type.onchange = stage.onchange = filter;
  more.onclick = append;
  retry.onclick = () => load(currentCommune);
  return load;
}
