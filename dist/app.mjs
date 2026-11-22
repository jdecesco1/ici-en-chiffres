import {initHealthMap} from './health.mjs';
import {initPollen} from './pollen.mjs';

const byId = id => document.getElementById(id);
const gps = byId('gps');
const locationStatus = byId('location-status');
const suggestions = byId('suggestions');
const health = initHealthMap({lat: 48.85, lon: 2.35});
const showPollen = initPollen();
const indicatorButtons = [...document.querySelectorAll('[data-indicator]')];
let place = {commune: {code: '75056', name: 'Paris'}};
let pollenPlace;
let pollenLookup;
let locationRequest;

function refreshPollen() {
  if (pollenPlace === place) return;
  pollenPlace = place;
  pollenLookup?.abort();
  pollenLookup = new AbortController();
  if (place.commune) showPollen(place.commune);
  else pollenAtPosition(place.position, pollenLookup.signal);
}

function selectIndicator(key) {
  const pollen = key === 'pollens';
  for (const button of indicatorButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.indicator === key));
  }
  byId('pollens').hidden = !pollen;
  byId('pollen-privacy').hidden = !pollen;
  byId('epidemies').hidden = pollen;
  if (pollen) refreshPollen();
  else health.selectIndicator(key);
}

const readIndicator = () => indicatorButtons.find(button => '#' + button.dataset.indicator === location.hash);

for (const button of indicatorButtons) {
  button.onclick = () => {
    if (button.getAttribute('aria-pressed') === 'true') return;
    const key = button.dataset.indicator;
    history.replaceState(null, '', '#' + key);
    selectIndicator(key);
  };
}
window.addEventListener('hashchange', () => {
  const button = readIndicator();
  if (button) selectIndicator(button.dataset.indicator);
});
selectIndicator(readIndicator()?.dataset.indicator || 'flu');

function setPlace(nextPlace) {
  place = nextPlace;
  if (!byId('pollens').hidden) refreshPollen();
}

function startLocation() {
  locationRequest?.abort();
  locationRequest = new AbortController();
  suggestions.hidden = true;
  gps.disabled = false;
  return locationRequest.signal;
}

async function selectRegion(position, signal, label) {
  try {
    const name = await health.locate(position, signal);
    if (!signal.aborted) {
      locationStatus.textContent = label ? `Lieu sélectionné · ${label}` : name ? 'Position mise à jour.' : 'Aucune région couverte à cet emplacement.';
    }
  } catch {
    if (!signal.aborted) locationStatus.textContent = 'La carte régionale est momentanément indisponible.';
  }
}

async function pollenAtPosition(position, signal) {
  showPollen({});
  byId('pollen-status').textContent = 'Recherche de la commune…';
  const url = new URL('https://geo.api.gouv.fr/communes');
  url.search = new URLSearchParams({lat: position.lat, lon: position.lon, fields: 'code,nom'});
  try {
    const response = await fetch(url, {signal: AbortSignal.any([signal, AbortSignal.timeout(12000)])});
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const [commune] = await response.json();
    if (!signal.aborted) await showPollen({code: commune?.code, name: commune?.nom});
  } catch {
    if (!signal.aborted) await showPollen({});
  }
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
    setPlace({position});
    await selectRegion(position, signal);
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
        locationStatus.textContent = 'Sélection de la région…';
        const {citycode, city} = feature.properties;
        setPlace({commune: {code: citycode, name: city}});
        await selectRegion({lat, lon}, signal, feature.properties.label);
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
