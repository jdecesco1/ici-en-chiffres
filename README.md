# À deux pas

Web app for browsing French public data around a GPS fix or a selected address. The interface is in French.

## Run locally

From this directory, run `python3 -m http.server 8765 --bind 127.0.0.1 --directory dist` and open `http://127.0.0.1:8765`. Use HTTPS for phone access, since browsers require a secure context for GPS. On iPhone, use Safari’s Add to Home Screen option. On Android, use Chrome’s install or Add to Home Screen option if available.

## Sources and coverage

| Source | Role | Notes |
| --- | --- | --- |
| [IGN Géoplateforme](https://www.data.gouv.fr/dataservices/api-geoplateforme-geocodage) | Address and reverse lookup | Resolves a place name and municipality code when available. |
| [IGN Plan IGN](https://cartes.gouv.fr/) | Basemap | Tiles are requested directly from IGN. |
| [DILA public service directory](https://www.data.gouv.fr/dataservices/api-annuaire-de-ladministration-et-des-services-publics) | Public offices | Physical locations in the selected commune or arrondissement, filtered and sorted by straight-line distance. |
| [Ministry of Education directory](https://www.data.gouv.fr/dataservices/annuaire-de-leducation-nationale) | Schools | Up to 24 open establishments with coordinates, sorted by distance. |
| [Government fuel prices](https://www.prix-carburants.gouv.fr/rubrique/opendata/) | Fuel stations and prices | Up to 24 nearby stations in feed coverage. Prices show their reported dates and any explicit unavailable status. |

The combined view shows up to six places per source. Category filters show the full set retrieved for that source. France's official [public API catalogue](https://www.data.gouv.fr/dataservices) also lists [Géorisques](https://www.data.gouv.fr/dataservices/api-georisques) and [Météo-France](https://www.data.gouv.fr/organizations/meteo-france/dataservices) feeds. The [national transport data portal](https://transport.data.gouv.fr/) lists transport feeds by operator or area.

## Location and connectivity

The browser asks for GPS permission only after the location button is pressed. The app keeps the selected position in memory and sends the coordinates needed for each query directly to the relevant upstream service. The service worker caches the application shell. Fresh search results and basemap tiles require connectivity.

## Santé · Épidémies

The map fetches the latest reporting week and the preceding week from the Odissé regional API when opened or when an indicator is selected. Percentages use emergency visits with a coded diagnosis as the denominator. Flu and COVID-19 cover all ages. Bronchiolitis covers infants under one year. Missing weekly observations appear as « Non communiqué ». The official bulletin link provides epidemic phases.

Regional outlines use [Contours administratifs 2026, 1 km generalization](https://www.data.gouv.fr/datasets/contours-administratifs). Overseas regions appear in separate insets.
