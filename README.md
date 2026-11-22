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
