const ign = 'https://data.geopf.fr/geocodage/';
export const labels = {service: 'Services publics', school: 'Éducation', fuel: 'Carburants'};

async function json(base, params, signal) {
  const url = new URL(base);
  url.search = new URLSearchParams(params);
  const response = await fetch(url, {signal: AbortSignal.any([signal, AbortSignal.timeout(12000)])});
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export function geocode(operation, params, signal) {
  return json(ign + operation, params, signal).then(data => data.features);
}

function records(host, dataset, params, signal) {
  return json(`https://${host}/api/explore/v2.1/catalog/datasets/${dataset}/records`, params, signal)
    .then(data => data.results);
}

const join = (...parts) => parts.filter(Boolean).join(' · ');

function array(value) {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function distance(a, b) {
  const radians = value => value * Math.PI / 180;
  const lat = radians(b.lat - a.lat);
  const lon = radians(b.lon - a.lon);
  const h = Math.sin(lat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(lon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}

export async function nearby(kind, center, radius, signal) {
  let rows;
  if (kind === 'service') {
    if (!/^[0-9A-Z]{5}$/.test(center.code ?? '')) throw new Error('Code commune indisponible');
    const params = {where: `categorie = 'SL' AND code_insee_commune = '${center.code}'`, limit: 100};
    const services = [];
    do {
      rows = await records('api-lannuaire.service-public.gouv.fr', 'api-lannuaire-administration',
        {...params, offset: services.length}, signal);
      services.push(...rows);
    } while (rows.length === params.limit && services.length < 9900);
    rows = services.flatMap(row => array(row.adresse)
      .filter(a => a.type_adresse === 'Adresse' && a.longitude && a.latitude)
      .slice(0, 1)
      .map(a => ({
        name: row.nom, lat: Number(a.latitude), lon: Number(a.longitude),
        address: join(a.numero_voie, a.code_postal, a.nom_commune), url: row.url_service_public
      })));
  } else {
    const school = kind === 'school';
    const field = school ? 'position' : 'geom';
    const point = `geom'POINT(${center.lon} ${center.lat})'`;
    const params = {where: `distance(${field}, ${point}, ${radius}km)`, order_by: `distance(${field}, ${point})`, limit: 24};
    if (school) {
      params.where += " AND etat = 'OUVERT'";
      rows = (await records('data.education.gouv.fr', 'fr-en-annuaire-education', params, signal))
        .map(row => ({
          name: row.nom_etablissement, ...row.position, address: join(row.adresse_1, row.nom_commune),
          detail: join(row.type_etablissement, row.statut_public_prive), url: row.web
        }));
    } else {
      rows = (await records('data.economie.gouv.fr', 'prix-des-carburants-en-france-flux-instantane-v2', params, signal))
        .map(row => ({
          name: 'Station-service', ...row.geom, address: join(row.adresse, row.ville),
          prices: ['gazole', 'e10', 'sp95', 'sp98', 'e85', 'gplc'].filter(key => row[key + '_prix'] != null)
            .map(key => ({fuel: key === 'gazole' ? 'Gazole' : key.toUpperCase(), value: row[key + '_prix'],
              date: row[key + '_maj'], unavailable: row.carburants_indisponibles?.some(fuel => fuel.toLowerCase() === key)}))
        }));
    }
  }
  return rows.filter(row => Number.isFinite(row.lat) && Number.isFinite(row.lon))
    .map(row => ({...row, kind, distance: distance(center, row)}))
    .filter(row => row.distance <= radius)
    .sort((a, b) => a.distance - b.distance);
}
