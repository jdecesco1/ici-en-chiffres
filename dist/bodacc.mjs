import {departmentCode} from './violences.mjs';
import {clean, getJson, initAddressMap, mapAddress, normalize} from './address-map.mjs';

const endpoint = 'https://www.bodacc.fr/api/explore/v2.1/catalog/datasets/annonces-commerciales/records';
const noticePage = 'https://www.bodacc.fr/pages/annonces-commerciales-detail/';
const pageSize = 20;
const resultLimit = 10000;
const dateFormat = new Intl.DateTimeFormat('fr-FR', {dateStyle: 'medium', timeZone: 'UTC'});
const quote = value => JSON.stringify(value);
const isSiren = value => /^\d{9}$/.test(value) && value !== '000000000';

function decode(raw) {
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
}

function officeAddress(raw) {
  if (!raw) return null;
  const street = clean(raw.nomVoie) ? [raw.typeVoie, raw.nomVoie].map(clean).filter(Boolean).join(' ') : '';
  return mapAddress({number: raw.numeroVoie, street,
    extra: raw.complGeographique, postcode: raw.codePostal, town: raw.ville, country: raw.pays});
}

function addDetail(list, heading, value) {
  const label = document.createElement('dt');
  const detail = document.createElement('dd');
  const group = document.createElement('div');
  label.textContent = heading;
  detail.textContent = value;
  group.append(label, detail);
  list.append(group);
}

function legalEntities(raw, role = '') {
  const entries = decode(raw)?.personne;
  return (Array.isArray(entries) ? entries : [entries])
    .filter(person => person && (clean(person.denomination) || clean(person.nom) || clean(person.prenom)))
    .map(person => ({
      name: clean(person.denomination) || [person.prenom, person.nom].map(clean).filter(Boolean).join(' '),
      siren: String(person.numeroImmatriculation?.numeroIdentification ?? '').replace(/\s/g, ''),
      address: officeAddress(person.adresseSiegeSocial),
      role
    }));
}

function notice(row, search) {
  let companies = legalEntities(row.listepersonnes);
  if (search) {
    companies.push(...legalEntities(row.listeprecedentexploitant, 'Ancien exploitant'),
      ...legalEntities(row.listeprecedentproprietaire, 'Ancien propriétaire'));
    companies = companies.filter(company => search.siren ? company.siren === search.siren
      : normalize(company.name).includes(search.name));
  }
  const names = [...new Set(companies.map(company => company.name))];
  const date = new Date(row.dateparution);
  if (!names.length || !/^[A-Z]\d{9,15}$/.test(row.id) || !Number.isFinite(date.getTime())) return null;

  const item = document.createElement('li');
  item.id = `bodacc-avis-${row.id}`;
  item.tabIndex = -1;
  const dateNode = document.createElement('time');
  dateNode.dateTime = row.dateparution;
  dateNode.textContent = dateFormat.format(date);
  const description = document.createElement('div');
  description.className = 'bodacc-notice';
  const name = document.createElement('strong');
  name.className = 'bodacc-notice-name';
  name.textContent = names.join(' · ');
  const meta = document.createElement('p');
  meta.className = 'bodacc-notice-meta';
  if (row.familleavis_lib) {
    const family = document.createElement('span');
    family.className = 'bodacc-family';
    family.textContent = row.familleavis_lib;
    meta.append(family);
  }
  if (row.typeavis_lib) meta.append(row.typeavis_lib);
  description.append(name, meta);
  const details = document.createElement('dl');
  const activityLists = [decode(row.listepersonnes)?.personne, decode(row.listeetablissements)?.etablissement]
    .flatMap(value => Array.isArray(value) ? value : value ? [value] : []);
  const activities = [...new Set(activityLists.map(entry => clean(entry.activite)).filter(Boolean))];
  if (activities.length) addDetail(details, 'Activité', activities.join(' · '));
  const act = decode(row.acte);
  if (act?.dateCommencementActivite) {
    const startDate = new Date(act.dateCommencementActivite);
    addDetail(details, 'Date de commencement', Number.isFinite(startDate.getTime())
      ? dateFormat.format(startDate) : clean(act.dateCommencementActivite));
  }
  const comments = [act?.descriptif, act?.vente?.opposition, decode(row.modificationsgenerales)?.descriptif,
    decode(row.divers)?.descriptif].map(clean).filter(Boolean);
  for (const comment of [...new Set(comments)]) addDetail(details, 'Commentaire BODACC', comment);
  if (row.familleavis === 'vente') {
    const previousOwners = legalEntities(row.listeprecedentproprietaire);
    const previousOperators = legalEntities(row.listeprecedentexploitant);
    const currentOwners = legalEntities(row.listepersonnes);
    const people = entries => entries.map(({name}) => name).join(' · ');
    if (previousOwners.length) addDetail(details, 'Ancien propriétaire', people(previousOwners));
    else if (previousOperators.length) addDetail(details, 'Ancien propriétaire', people(previousOperators));
    if (currentOwners.length) addDetail(details, 'Nouveau propriétaire', people(currentOwners));
  }
  const judgment = decode(row.jugement);
  if (judgment) {
    const judgmentDate = /^\d{4}-\d{2}-\d{2}$/.test(judgment.date) ? new Date(judgment.date) : null;
    const decision = [clean(judgment.nature) || clean(judgment.famille),
      Number.isFinite(judgmentDate?.getTime()) ? dateFormat.format(judgmentDate) : ''].filter(Boolean).join(' · ');
    if (decision) addDetail(details, 'Jugement', decision);
    if (clean(judgment.complementJugement)) addDetail(details, 'Complément jugement', clean(judgment.complementJugement));
  }
  for (const company of companies) {
    if (search) {
      if (isSiren(company.siren)) {
        const label = companies.length === 1 ? 'SIREN' : `SIREN · ${company.name}`;
        addDetail(details, label, company.siren.replace(/^(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3'));
      }
      if (company.role) {
        const label = companies.length === 1 ? 'Rôle dans l’avis' : `Rôle dans l’avis · ${company.name}`;
        addDetail(details, label, company.role);
      }
    }
    const label = companies.length === 1 ? 'Siège social' : `Siège social · ${company.name}`;
    addDetail(details, label, company.address?.label || 'Adresse non publiée dans l’avis.');
  }
  description.append(details);
  const link = document.createElement('a');
  const url = new URL(noticePage);
  url.searchParams.set('q.id', `id:${row.id}`);
  link.href = url.href;
  link.textContent = 'Lire l’avis';
  link.setAttribute('aria-label', `Lire l’avis BODACC · ${names.join(', ')} · ${dateNode.textContent}`);
  const actions = document.createElement('div');
  actions.className = 'address-actions';
  const showOnMap = document.createElement('button');
  showOnMap.type = 'button';
  showOnMap.textContent = 'Voir sur la carte';
  showOnMap.setAttribute('aria-label', `Voir sur la carte · ${names.join(', ')} · ${dateNode.textContent}`);
  showOnMap.setAttribute('aria-controls', 'bodacc-map-section');
  const mapStatus = document.createElement('p');
  mapStatus.className = 'address-notice-status';
  mapStatus.setAttribute('role', 'status');
  description.append(mapStatus);
  actions.append(showOnMap, link);
  item.append(dateNode, description, actions);
  return {item, names, date: dateNode.textContent, family: row.familleavis, familyLabel: row.familleavis_lib, showOnMap, mapStatus,
    addresses: companies.map(company => company.address).filter(Boolean), points: new Set(), located: false};
}

function publicationPeriod(years) {
  const end = new Date();
  const start = new Date(end);
  start.setUTCFullYear(end.getUTCFullYear() - years);
  if (start.getUTCMonth() !== end.getUTCMonth()) start.setUTCDate(0);
  return [start, end].map(date => date.toISOString().slice(0, 10));
}

export function initBodacc() {
  const byId = id => document.getElementById(id);
  const place = byId('bodacc-place');
  const kinds = [...byId('bodacc-kinds').querySelectorAll('input[type=checkbox]')];
  const status = byId('bodacc-status');
  const list = byId('bodacc-list');
  const more = byId('bodacc-more');
  const form = byId('bodacc-search');
  const input = byId('bodacc-company');
  const scope = byId('bodacc-search-scope');
  const cityOption = scope.querySelector('[value=commune]');
  const searchError = byId('bodacc-search-error');
  const clear = byId('bodacc-clear');
  const localScope = byId('bodacc-local-scope');
  const localSource = byId('bodacc-local-source');
  const officeMap = initAddressMap('bodacc', 'des sièges sociaux');
  const noticePages = new Map();
  const pageCacheDuration = 5 * 60 * 1000;
  const pageCacheLimit = 50;
  let commune = {};
  let companySearch;
  let locationRequest;
  let noticesRequest;
  let locationFilter;
  let period;
  let offset = 0;
  const usesCommune = () => !companySearch || scope.value === 'commune';

  async function load() {
    const search = companySearch;
    const local = usesCommune();
    if (local && !locationFilter) return;
    noticesRequest?.abort();
    noticesRequest = new AbortController();
    const {signal} = noticesRequest;
    const [since, until] = period;
    const filters = [local && locationFilter, search?.filter,
      `dateparution >= date'${since}'`, `dateparution <= date'${until}'`].filter(Boolean);
    if (!search) filters.push('search(listepersonnes, "pm")');
    const selectedKinds = kinds.filter(kind => kind.checked).map(kind => kind.value);
    if (selectedKinds.length < kinds.length) {
      filters.push(selectedKinds.length
        ? `familleavis IN (${selectedKinds.map(quote).join(',')})`
        : 'familleavis = "__aucune_categorie_selectionnee__"');
    }

    const url = new URL(endpoint);
    url.search = new URLSearchParams({
      select: 'id,dateparution,familleavis,familleavis_lib,typeavis_lib,listepersonnes,listeetablissements,acte,jugement,modificationsgenerales,divers' +
        ',listeprecedentexploitant,listeprecedentproprietaire',
      where: filters.join(' AND '),
      order_by: 'dateparution desc, id desc',
      limit: pageSize
    });

    more.disabled = true;
    status.textContent = search ? 'Recherche en cours…' : 'Chargement des avis…';
    try {
      let hasMore = false;
      let capped = false;
      for (let attempt = 0; attempt < (search ? 3 : 1); attempt++) {
        url.searchParams.set('offset', offset);
        const key = url.href;
        const cached = noticePages.get(key);
        let data = cached?.data;
        if (!cached || cached.expiresAt <= Date.now()) {
          data = await getJson(url, signal);
          if (signal.aborted) return;
          noticePages.delete(key);
          noticePages.set(key, {data, expiresAt: Date.now() + pageCacheDuration});
          if (noticePages.size > pageCacheLimit) noticePages.delete(noticePages.keys().next().value);
        }
        const {results, total_count: total} = data;
        const page = results.map(row => notice(row, search)).filter(Boolean);
        list.append(...page.map(({item}) => item));
        officeMap.add(page);
        offset += results.length;
        capped = offset < total && offset + pageSize > resultLimit;
        hasMore = results.length > 0 && offset < total && !capped;
        if (page.length || !hasMore) break;
      }
      more.hidden = !hasMore;
      const count = list.childElementCount;
      more.textContent = count ? 'Afficher plus d’avis' : 'Poursuivre la recherche';
      if (search) {
        const summary = count ? `${count} avis affiché${count > 1 ? 's' : ''}.`
          : hasMore || capped ? 'Aucun avis correspondant dans les résultats parcourus.'
          : 'Aucun avis correspondant trouvé sur cette période.';
        status.textContent = capped ? `${summary} Précisez le nom ou utilisez le SIREN.` : summary;
      } else {
        status.textContent = count ? '' : hasMore ? 'Aucun avis correspondant dans cette page.'
          : 'Aucun avis correspondant trouvé pour cette commune.';
      }
    } catch {
      if (!signal.aborted) {
        status.textContent = 'Les avis BODACC sont momentanément indisponibles.';
        more.textContent = 'Réessayer';
        more.hidden = false;
      }
    } finally {
      if (!signal.aborted) more.disabled = false;
    }
  }

  function resetNotices() {
    noticesRequest?.abort();
    period = publicationPeriod(companySearch ? 2 : 1);
    offset = 0;
    list.replaceChildren();
    more.hidden = true;
    officeMap.reset();
  }

  function updateScope() {
    const searching = Boolean(companySearch);
    localScope.hidden = searching;
    localSource.hidden = !usesCommune();
    clear.hidden = !searching;
    const area = usesCommune() ? commune.name || 'Commune sélectionnée' : 'France entière';
    place.textContent = searching ? `Résultats pour « ${companySearch.term} » · ${area}` : commune.name || '';
  }

  async function restart() {
    locationRequest?.abort();
    locationFilter = undefined;
    resetNotices();
    updateScope();
    if (!usesCommune()) {
      load();
      return;
    }
    const {code, name} = commune;
    const department = departmentCode(code);
    if (!department || !name) {
      status.textContent = 'Recherchez une commune ou utilisez votre position.';
      return;
    }

    locationRequest = new AbortController();
    const {signal} = locationRequest;
    status.textContent = 'Recherche de la commune…';
    const info = await getJson(`https://geo.api.gouv.fr/communes/${code}?fields=nom,codesPostaux`, signal).catch(() => ({}));
    if (signal.aborted) return;
    const postcodes = (info.codesPostaux || []).map(String).filter(postcode => /^\d{5}$/.test(postcode));
    const area = [`numerodepartement = ${quote(department)}`];
    if (postcodes.length) area.push(`cp IN (${postcodes.map(quote).join(',')})`);
    locationFilter = `ville = ${quote(info.nom || name)} AND (${area.join(' OR ')})`;
    load();
  }

  form.onsubmit = event => {
    event.preventDefault();
    const term = clean(input.value);
    const digits = term.replace(/[ .-]/g, '');
    const siren = isSiren(digits) ? digits : '';
    const words = clean(term.replace(/[^\p{L}\p{N}]+/gu, ' '));
    if (!siren && /^\d{8,}$/.test(digits)) {
      searchError.textContent = 'Saisissez un numéro SIREN à 9 chiffres valide.';
      return;
    }
    const name = normalize(words);
    if (!siren && name.length < 2) {
      searchError.textContent = 'Saisissez au moins deux caractères du nom de l’entreprise.';
      return;
    }
    searchError.textContent = '';
    companySearch = {term, siren, name, filter: siren ? `registre = ${quote(siren)}`
      : `search(commercant, ${quote(words)})`};
    restart();
  };
  input.oninput = () => { searchError.textContent = ''; };
  scope.onchange = () => {
    if (companySearch) restart();
  };
  clear.onclick = () => {
    companySearch = undefined;
    input.value = '';
    searchError.textContent = '';
    input.focus();
    restart();
  };
  for (const kind of kinds) kind.onchange = () => {
    resetNotices();
    load();
  };
  more.onclick = load;

  return nextCommune => {
    const changed = nextCommune.code !== commune.code || nextCommune.name !== commune.name;
    commune = nextCommune;
    cityOption.textContent = commune.name || 'Commune sélectionnée';
    cityOption.disabled = !commune.name || !departmentCode(commune.code);
    if (!companySearch || (usesCommune() && changed)) restart();
  };
}
