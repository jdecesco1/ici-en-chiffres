import {clean, getJson} from './address-map.mjs';

const boamp = 'https://www.boamp.fr/api/explore/v2.1/catalog/datasets/boamp/records';
const decp = 'https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/decp-2022-marches-valides/records';
const geo = 'https://geo.api.gouv.fr/communes';
const arrondissementRanges = {75056: [75101, 20], 69123: [69381, 9], 13055: [13201, 16]};
const dateFormat = new Intl.DateTimeFormat('fr-FR', {dateStyle: 'medium', timeZone: 'Europe/Paris'});
const deadlineFormat = new Intl.DateTimeFormat('fr-FR', {dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Paris'});
const euros = new Intl.NumberFormat('fr-FR', {style: 'currency', currency: 'EUR'});
const quote = value => JSON.stringify(value);
const csv = values => values.map(quote).join(',');
const words = value => clean(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const text = value => clean(value?.['#text'] ?? value);
const dateLabel = (value, format = dateFormat) => Number.isFinite(Date.parse(value)) ? format.format(new Date(value)) : '';
const field = key => key.toLowerCase().replace(/[^a-z]/g, '');

async function readCommune(commune, awards, signal) {
  const info = await getJson(`${geo}/${commune.code}?fields=nom,codesPostaux`, signal).catch(() => ({}));
  signal.throwIfAborted();
  const postcodes = (info.codesPostaux || []).filter(code => /^\d{5}$/.test(code));
  const city = {name: info.nom || commune.name, codes: [commune.code], postcodes, uniquePostcodes: []};
  if (!awards) return city;
  const arrondissements = arrondissementRanges[commune.code];
  if (arrondissements) {
    const [first, count] = arrondissements;
    city.codes.push(...Array.from({length: count}, (_, index) => String(first + index)));
    city.uniquePostcodes = postcodes;
  } else {
    const unique = await Promise.all(postcodes.map(async postcode => {
      const result = await getJson(`${geo}?codePostal=${postcode}&fields=code`, signal).catch(() => []);
      return result.length && result.every(item => item.code === commune.code) ? postcode : null;
    }));
    signal.throwIfAborted();
    city.uniquePostcodes = unique.filter(Boolean);
  }
  return city;
}

function readExecution(data, city) {
  const town = words(city.name);
  const matches = new Set();
  const cpvs = new Set();

  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const entry of node) walk(entry);
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      const normalized = field(key);
      if ((normalized === 'classprincipale' || normalized.endsWith('itemclassificationcode')) && /^\d{8}(?:-\d)?$/.test(text(value))) {
        cpvs.add(text(value));
      }
      if (normalized === 'cacrealizedlocation') {
        for (const location of Array.isArray(value) ? value : [value]) {
          const address = location?.['cac:Address'];
          const name = text(address?.['cbc:CityName']);
          const postcode = text(address?.['cbc:PostalZone']);
          const locality = words(name).replace(/ (?:cedex(?: \d+)?|\d{1,2}(?:e|er|eme)?(?: arrondissement)?)$/, '');
          if (locality === town && (!/^\d{5}$/.test(postcode) || !city.postcodes.length || city.postcodes.includes(postcode))) {
            matches.add([text(address['cbc:StreetName']), [postcode, name].filter(Boolean).join(' ')].filter(Boolean).join(', '));
          }
        }
      } else if (['lieuexecution', 'lieuexecutionprincipal', 'lieuprestation'].includes(normalized)) {
        const label = text(value);
        const codes = label.match(/\b\d{5}\b/g) || [];
        const normalizedLabel = words(label);
        const cityOccurs = ` ${normalizedLabel} `.includes(` ${town} `);
        const streetMention = ['rue', 'avenue', 'route', 'boulevard', 'place', 'chemin'].some(way =>
          ['de', 'du', 'des', 'd'].some(article => ` ${normalizedLabel} `.includes(` ${way} ${article} ${town} `)));
        const postcodeMismatch = codes.length && city.postcodes.length && !codes.some(code => city.postcodes.includes(code));
        if (cityOccurs && !streetMention && !postcodeMismatch) matches.add(label);
      }
      walk(value);
    }
  }

  walk(data);
  return cpvs.size && ![...cpvs].some(code => code.startsWith('45')) ? [] : [...matches];
}

function tender(row, city) {
  let execution;
  try {
    execution = readExecution(JSON.parse(row.donnees), city);
  } catch {
    return null;
  }
  if (!execution.length || !/^\d{2}-\d+$/.test(row.idweb) || !clean(row.objet)) return null;
  const url = new URL('https://www.boamp.fr/pages/avis/');
  url.searchParams.set('q', `idweb:${row.idweb}`);
  const deadline = dateLabel(row.datelimitereponse, deadlineFormat);
  return {key: row.idweb, title: clean(row.objet), date: row.dateparution, dateLabel: 'Publication', link: url.href,
    label: 'Lire l’avis BOAMP', facts: [
      ['Acheteur', clean(row.nomacheteur)],
      ['Lieu d’exécution', execution.join(' · ')],
      ['Date limite de réponse', deadline]
    ]};
}

function award(row, city) {
  if (!clean(row.objet) || !clean(row.id) || !/^\d{14}$/.test(row.acheteur_id)) return null;
  const key = `${row.acheteur_id}/${row.id}`;
  const url = new URL(decp);
  url.search = new URLSearchParams({where: `id = ${quote(row.id)} AND acheteur_id = ${quote(row.acheteur_id)}`, limit: '1'});
  return {key, title: clean(row.objet), date: row.datenotification, dateLabel: 'Notification', link: url.href,
    label: 'Données officielles DECP (JSON)', facts: [
      ['Acheteur (SIRET)', row.acheteur_id],
      ['Lieu principal d’exécution', `${city.name} · ${row.lieuexecution_code}`],
      ['Montant publié', Number.isFinite(row.montant) && row.montant >= 0 ? euros.format(row.montant) : ''],
      ['Durée déclarée', row.dureemois > 0 ? `${row.dureemois} mois` : '']
    ]};
}

function render(record) {
  const item = document.createElement('li');
  const time = document.createElement('time');
  time.dateTime = record.date;
  time.textContent = `${record.dateLabel} · ${dateLabel(record.date)}`;
  const body = document.createElement('div');
  const name = document.createElement('strong');
  name.textContent = record.title;
  const details = document.createElement('dl');
  for (const [label, value] of record.facts) {
    if (!value) continue;
    const term = document.createElement('dt');
    const fact = document.createElement('dd');
    term.textContent = label;
    fact.textContent = value;
    details.append(term, fact);
  }
  const link = document.createElement('a');
  link.href = record.link;
  link.textContent = record.label;
  body.append(name, details, link);
  item.append(time, body);
  return item;
}

export function initMarches() {
  const byId = suffix => document.getElementById(`marches-${suffix}`);
  const heading = byId('place');
  const kind = byId('kind');
  const status = byId('status');
  const list = byId('list');
  const more = byId('more');
  let commune = {};
  let request;
  let city;
  let offset = 0;
  let since;
  const shown = new Set();

  async function load() {
    more.disabled = true;
    const {signal} = request;
    const awards = kind.value === 'awards';
    status.textContent = 'Chargement des marchés…';
    try {
      if (!city) {
        const selected = await readCommune(commune, awards, signal);
        signal.throwIfAborted();
        city = selected;
      }
      const area = [`(lieuexecution_typecode = "Code commune" AND lieuexecution_code IN (${csv(city.codes)}))`];
      if (city.uniquePostcodes.length) area.push(`(lieuexecution_typecode = "Code postal" AND lieuexecution_code IN (${csv(city.uniquePostcodes)}))`);
      const url = new URL(awards ? decp : boamp);
      const limit = awards ? 20 : 40;
      url.search = new URLSearchParams(awards ? {
        select: 'id,objet,acheteur_id,lieuexecution_code,montant,dureemois,datenotification,datepublicationdonnees',
        where: `(${area.join(' OR ')}) AND startswith(codecpv, "45") AND datenotification >= date'${since}'`,
        order_by: 'datenotification desc, datepublicationdonnees desc, id desc, acheteur_id desc',
        limit
      } : {
        select: 'idweb,objet,dateparution,datelimitereponse,nomacheteur,donnees',
        where: `type_marche = "TRAVAUX" AND nature = "APPEL_OFFRE" AND dateparution >= date'${since}' AND search(donnees, ${quote(words(city.name))})`,
        order_by: 'dateparution desc, idweb desc',
        limit
      });
      let available = false;
      let capped = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        url.searchParams.set('offset', offset);
        const {results, total_count: total} = await getJson(url, signal);
        if (signal.aborted) return;
        const previousCount = shown.size;
        for (const row of results) {
          const record = awards ? award(row, city) : tender(row, city);
          if (!record || shown.has(record.key)) continue;
          list.append(render(record));
          shown.add(record.key);
        }
        offset += results.length;
        capped = offset < total && offset + limit > 10000;
        available = results.length > 0 && offset < total && !capped;
        if (shown.size > previousCount || !available) break;
      }
      more.hidden = !available;
      more.textContent = shown.size ? 'Afficher la suite' : 'Poursuivre la recherche';
      const count = shown.size;
      const label = awards ? 'marché attribué' : 'avis';
      const plural = awards ? 'marchés attribués' : 'avis';
      status.textContent = count ? `${count} ${count === 1 ? label : plural} affiché${count > 1 ? 's' : ''}.`
        : available || capped ? 'Aucun résultat avec un lieu d’exécution identifiable parmi les données parcourues.'
          : 'Aucun résultat rattaché à cette commune sur la période.';
      if (capped) status.textContent += ' Limite de consultation de la source atteinte.';
    } catch {
      if (signal.aborted) return;
      status.textContent = 'La source est momentanément indisponible.';
      more.textContent = 'Réessayer';
      more.hidden = false;
    } finally {
      if (!signal.aborted) more.disabled = false;
    }
  }

  function restart() {
    request?.abort();
    request = new AbortController();
    city = undefined;
    offset = 0;
    const start = new Date();
    start.setUTCFullYear(start.getUTCFullYear() - 1);
    since = start.toISOString().slice(0, 10);
    shown.clear();
    list.replaceChildren();
    more.hidden = true;
    heading.textContent = commune.name || '';
    if (!/^(?:\d{5}|2[AB]\d{3})$/.test(commune.code ?? '') || !words(commune.name)) {
      status.textContent = 'Choisissez une commune pour consulter les marchés.';
      return;
    }
    load();
  }

  kind.onchange = restart;
  more.onclick = load;
  return selected => {
    commune = selected;
    restart();
  };
}
