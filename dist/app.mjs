import {initBodacc} from './bodacc.mjs';
import {initUrbanisme} from './urbanisme.mjs';
import {initMarches} from './marches.mjs';
import {communeIdentity, initInsee} from './insee.mjs';
import {initProperty, initWater} from './local-data.mjs';
import {initHealthMap} from './health.mjs';
import {initPollen} from './pollen.mjs';
import {initViolences} from './violences.mjs';
import {initRoad} from './road.mjs';

const byId = id => document.getElementById(id);
const gps = byId('gps');
const locationStatus = byId('location-status');
const suggestions = byId('suggestions');
const health = initHealthMap({lat: 48.85, lon: 2.35});
const showPollen = initPollen();
const showInsee = initInsee();
const showLocal = new Map([
  ['eau-potable', initWater()],
  ['immobilier', initProperty()],
  ['bodacc', initBodacc()],
  ['urbanisme', initUrbanisme()],
  ['marches-publics', initMarches()]
]);
const showViolences = initViolences();
const road = initRoad();
const indicatorButtons = [...document.querySelectorAll('[data-indicator]')];
let place = {position: {lat: 48.85, lon: 2.35}, commune: {code: '75056', name: 'Paris'}};
let selectedIndicator;
let pollenPlace;
let locationRequest;

function refreshPollen() {
  if (pollenPlace === place) return;
  pollenPlace = place;
  showPollen(place.commune || {});
}

function selectIndicator(key) {
  selectedIndicator = key;
  const insee = key === 'insee';
  const pollen = key === 'pollens';
  const violence = key === 'violences';
  const traffic = key === 'accidents' || key === 'accidents-live';
  for (const button of indicatorButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.indicator === key));
  }
  byId('other-indicators').open = byId('other-indicators').contains(
    indicatorButtons.find(button => button.dataset.indicator === key));
  for (const indicator of showLocal.keys()) byId(indicator).hidden = indicator !== key;
  byId('insee').hidden = !insee;
  byId('pollens').hidden = !pollen;
  byId('violences').hidden = !violence;
  byId('road').hidden = !traffic;
  byId('epidemies').hidden = insee || pollen || violence || traffic || showLocal.has(key);
  if (!traffic) road.stop();
  if (showLocal.has(key)) showLocal.get(key)(communeIdentity(place.commune));
  else if (insee) showInsee(place.commune);
  else if (pollen) refreshPollen();
  else if (violence) showViolences(place);
  else if (traffic) road.show(key, place);
  else health.selectIndicator(key);
}

const indicatorHash = key => key === 'violences' ? '#crimes-et-delits' : '#' + key;
const readIndicator = () => {
  const hash = location.hash === '#violences' ? '#crimes-et-delits' : location.hash;
  return indicatorButtons.find(button => indicatorHash(button.dataset.indicator) === hash);
};

for (const button of indicatorButtons) {
  button.onclick = () => {
    if (button.getAttribute('aria-pressed') === 'true') return;
    const key = button.dataset.indicator;
    history.replaceState(null, '', indicatorHash(key));
    selectIndicator(key);
  };
}
window.addEventListener('hashchange', () => {
  const button = readIndicator();
  if (button) selectIndicator(button.dataset.indicator);
});
selectIndicator(readIndicator()?.dataset.indicator || 'bodacc');

function setPlace(nextPlace) {
  place = nextPlace;
  showLocal.get(selectedIndicator)?.(communeIdentity(place.commune));
  if (!byId('insee').hidden) showInsee(place.commune);
  if (!byId('pollens').hidden) refreshPollen();
  if (!byId('violences').hidden) showViolences(place);
  if (!byId('road').hidden) road.show(selectedIndicator, place);
}

function startLocation() {
  locationRequest?.abort();
  locationRequest = new AbortController();
  suggestions.hidden = true;
  gps.disabled = false;
  return locationRequest.signal;
}

async function selectPlace(nextPlace, signal) {
  if (signal.aborted) return;
  setPlace(nextPlace);
  const label = nextPlace.label || nextPlace.commune?.name;
  if (label) locationStatus.textContent = `Lieu sélectionné · ${label}`;
  try {
    const region = await health.locate(nextPlace.position, signal);
    if (signal.aborted || label) return;
    locationStatus.textContent = region
      ? `Commune non identifiée · Région sélectionnée : ${region}`
      : 'Commune non identifiée. Recherchez une commune ou une adresse.';
  } catch {
    if (!signal.aborted && !label) locationStatus.textContent = 'Commune non identifiée. Recherchez une commune ou une adresse.';
  }
}

async function lookupCommune(position, signal) {
  const url = new URL('https://geo.api.gouv.fr/communes');
  url.search = new URLSearchParams({lat: position.lat, lon: position.lon, fields: 'code,nom'});
  const response = await fetch(url, {signal: AbortSignal.any([signal, AbortSignal.timeout(12000)])});
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const [commune] = await response.json();
  return commune?.code && commune.nom ? {code: commune.code, name: commune.nom} : undefined;
}

gps.onclick = () => {
  const signal = startLocation();
  if (!navigator.geolocation) {
    locationStatus.textContent = 'GPS indisponible. Recherchez une commune ou une adresse.';
    return;
  }
  gps.disabled = true;
  locationStatus.textContent = 'Localisation en cours…';
  navigator.geolocation.getCurrentPosition(async ({coords}) => {
    if (signal.aborted) return;
    const position = {lat: coords.latitude, lon: coords.longitude};
    locationStatus.textContent = 'Recherche de votre commune…';
    const commune = await lookupCommune(position, signal).catch(() => undefined);
    await selectPlace({position, commune}, signal);
    if (!signal.aborted) gps.disabled = false;
  }, () => {
    if (signal.aborted) return;
    gps.disabled = false;
    locationStatus.textContent = 'Position indisponible. Vous pouvez rechercher une commune ou une adresse.';
  }, {timeout: 10000, maximumAge: 60000});
};

byId('search').onsubmit = async event => {
  event.preventDefault();
  const signal = startLocation();
  const q = byId('query').value.trim();
  if (q.length < 3) {
    locationStatus.textContent = 'Saisissez au moins trois caractères.';
    return;
  }
  locationStatus.textContent = 'Recherche d’adresses…';
  const url = new URL('https://data.geopf.fr/geocodage/search');
  url.search = new URLSearchParams({q, limit: 5});
  try {
    const response = await fetch(url, {signal: AbortSignal.any([signal, AbortSignal.timeout(12000)])});
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const {features} = await response.json();
    if (signal.aborted) return;
    suggestions.replaceChildren();
    for (const feature of features) {
      const [lon, lat] = feature.geometry.coordinates;
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = feature.properties.label;
      button.onclick = async () => {
        suggestions.hidden = true;
        const {citycode, city} = feature.properties;
        await selectPlace({position: {lat, lon}, commune: {code: citycode, name: city}, label: feature.properties.label}, signal);
      };
      item.append(button);
      suggestions.append(item);
    }
    suggestions.hidden = !features.length;
    locationStatus.textContent = features.length ? 'Choisissez un lieu dans les résultats.' : 'Aucun lieu trouvé.';
  } catch {
    if (!signal.aborted) locationStatus.textContent = 'La recherche IGN est momentanément indisponible.';
  }
};

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
