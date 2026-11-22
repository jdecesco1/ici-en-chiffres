# À deux pas

French-language web app for exploring weekly respiratory surveillance by region and pollen forecasts by commune.

## Run locally

From this directory, run `python3 -m http.server 8765 --bind 127.0.0.1 --directory dist` and open `http://127.0.0.1:8765`. Use HTTPS for GPS on a phone. The web app can be added to the home screen through Safari on iPhone or Chrome on Android.

## Sources

- [Santé publique France · Odissé](https://odisse.santepubliquefrance.fr/bulletin-ira/milieu-hospitalier/) provides weekly regional emergency visit indicators. Flu and suspected COVID-19 cover all ages. Bronchiolitis covers infants under one year. Percentages use emergency visits with a coded diagnosis as the denominator. The app compares the latest reporting week with the preceding week and labels missing observations as « Non communiqué ».
- [Santé publique France · Bulletins](https://www.santepubliquefrance.fr/grippe/donnees) provides official epidemic phases.
- [Contours administratifs](https://www.data.gouv.fr/datasets/contours-administratifs) provides the regional boundaries, using the 2026 edition at 1 km generalization. The browser matches GPS coordinates to these outlines for the epidemic map.
- [IGN Géoplateforme](https://www.data.gouv.fr/dataservices/api-geoplateforme-geocodage) resolves manually entered towns and addresses.

- [Atmo France · Indice pollen](https://www.data.gouv.fr/datasets/indice-pollen) supplies forecasts for today and the next two days in metropolitan France. GPS coordinates are sent to the [API Découpage administratif](https://www.data.gouv.fr/dataservices/api-decoupage-administratif-api-geo) to identify the commune. Only the commune code is sent to Atmo France.

The application shell is cached. Current surveillance data and address search require connectivity.


## Violences physiques hors cadre familial

The initial release embeds the [SSMSI July 2026 open data edition](https://www.data.gouv.fr/datasets/bases-statistiques-communale-departementale-et-regionale-de-la-delinquance-enregistree-par-la-police-et-la-gendarmerie-nationales). It contains annual victim counts and official rates per 1,000 inhabitants for 2021–2025. Department and commune data come from the respective official tables. Commune rows marked as unpublished are omitted. The map uses 2026 department outlines generalized to 1 km. A future SSMSI edition requires refreshing the bundled snapshot.

## Accidents routiers

The historical layer uses ONISR BAAC records for 2025, with a fatal-accident filter based on at least one fatality in the user file. Department charts count all recorded injury crashes for 2021–2025. To regenerate the local dataset, download the five characteristics CSVs as `caract-2021.csv` through `caract-2025.csv` and the 2025 users CSV as `usagers-2025.csv`, then run `python3 scripts/import-baac.py /path/to/csvs`.

The ongoing layer fetches the hourly Bison Futé DATEX II aggregate through the site's same-origin Worker. The browser filters distance locally. Build the Worker with `node scripts/build-worker.mjs`.
