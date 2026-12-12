# GéoBODACC

French-language web app for exploring BODACC notices, planning permissions and public works contracts by commune. Additional local indicators are available in the « Autres » tab.

## Run locally

From this directory, run `python3 -m http.server 8765 --bind 127.0.0.1 --directory dist` and open `http://127.0.0.1:8765`. Use HTTPS for GPS on a phone. The web app can be added to the home screen through Safari on iPhone or Chrome on Android.

## Sources

- [Santé publique France · Odissé](https://odisse.santepubliquefrance.fr/bulletin-ira/milieu-hospitalier/) provides weekly regional emergency visit indicators. Flu and suspected COVID-19 cover all ages. Bronchiolitis covers infants under one year. Percentages use emergency visits with a coded diagnosis as the denominator. The app compares the latest reporting week with the preceding week and labels missing observations as « Non communiqué ».
- [Réseau Sentinelles, IPLESP (Inserm/Sorbonne Université)](https://www.sentiweb.fr/) provides the weekly mainland-France estimates of flu and COVID-19 cases seen by GPs, per 100,000 residents. The site reads the national bulletin RSS feed and links to the bulletin for the displayed week.
- [Santé publique France · Bulletins](https://www.santepubliquefrance.fr/grippe/donnees) provides official epidemic phases.
- [Contours administratifs](https://www.data.gouv.fr/datasets/contours-administratifs) provides the regional boundaries, using the 2026 edition at 1 km generalization. The browser matches GPS coordinates to these outlines for the epidemic map.
- [IGN Géoplateforme](https://www.data.gouv.fr/dataservices/api-geoplateforme-geocodage) resolves manually entered towns and addresses.

- [Atmo France · Indice pollen](https://www.data.gouv.fr/datasets/indice-pollen) supplies forecasts for today and the next two days in metropolitan France. GPS coordinates are sent to the [API Découpage administratif](https://www.data.gouv.fr/dataservices/api-decoupage-administratif-api-geo) to identify the commune. Only the commune code is sent to Atmo France.

The application shell is cached. Current surveillance data and address search require connectivity.


## Crimes et délits

The initial release embeds the [SSMSI July 2026 open data edition](https://www.data.gouv.fr/datasets/bases-statistiques-communale-departementale-et-regionale-de-la-delinquance-enregistree-par-la-police-et-la-gendarmerie-nationales). The tab shows the « Violences physiques hors cadre familial » indicator for 2021–2025, as recorded victims and official rates per 1,000 inhabitants. Department and commune data come from the respective official tables. Commune rows marked as unpublished are omitted. The map uses 2026 department outlines generalized to 1 km. A future SSMSI edition requires refreshing the bundled snapshot.

## Accidents routiers

The historical layer uses ONISR BAAC records for 2025, with a fatal-accident filter based on at least one fatality in the user file. Department charts count all recorded injury crashes for 2021–2025. To regenerate the local dataset, download the five characteristics CSVs as `caract-2021.csv` through `caract-2025.csv` and the 2025 users CSV as `usagers-2025.csv`, then run `python3 scripts/import-baac.py /path/to/csvs`.

The ongoing layer fetches the hourly Bison Futé DATEX II aggregate through the site's same-origin Worker. The browser filters distance locally. Build the Worker with `node scripts/build-worker.mjs`.

## Cloudflare Free public beta

`wrangler.jsonc` deploys the staged PWA as Workers Static Assets. The public beta reads the same static snapshots for every visitor. The existing Sites deployment still uses the original upstream endpoints.

```sh
python3 scripts/refresh-snapshots.py
python3 scripts/build-cloudflare.py
npx wrangler deploy --dry-run
npx wrangler deploy
```

Authenticate Wrangler with `npx wrangler login` in the target account before the first live deployment. For local verification, run `npx wrangler dev` after staging. The public build does not require a Worker script or a paid storage binding.

The [refresh workflow](.github/workflows/refresh-cloudflare.yml) runs daily at 13:40 Paris time. It refreshes pollen, respiratory surveillance and Bison Futé. At :40 of every other hour it refreshes Bison Futé only, reusing the daily files from the last deployment. A failed run leaves the last published deployment available.

To activate it, push this project to the default branch of a GitHub repository with Actions enabled. Set the Actions secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` using the [Cloudflare CI setup](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/), then run **Refresh Cloudflare data** manually once. Set the repository variable `CLOUDFLARE_SITE_URL` to the resulting public HTTPS origin, without a path. The hourly workflow uses that origin to load the published daily archive.

### Shared data for future iOS and Android clients

The following HTTPS paths are versioned independently of the UI. Clients can cache them and render their own maps and charts.

| Path | Format |
| --- | --- |
| `/data/v1/respiratory.json` | Indicator keys with observations containing `region` (INSEE code), `date` (reporting week start) and `share` (fraction, or null if unavailable). |
| `/data/v1/pollen-index.json` | Snapshot date and available department keys. |
| `/data/v1/pollen/{department}.json` | INSEE commune code to commune name and days keyed by ISO date. Each day contains the reported level, label and dominant pollens. Atmo France and AASQA, ODbL. |
| `/data/v1/road-accidents.json` | Source publication timestamp and geolocated accident records with available validity dates, road and public comment. Filter by validity and distance on the device. |

Historical accident tiles and violence data are also served as static files. For a native release, publish their agreed schemas under versioned paths before older app releases begin depending on them. Address search and GPS-to-commune lookup use their current geographic services. Road maps use [OpenStreetMap tiles](https://operations.osmfoundation.org/policies/tiles/).

## Chiffres Insee

The commune profile uses the [territorial comparator](https://www.insee.fr/fr/statistiques/2521169), [households census](https://www.insee.fr/fr/statistiques/9006073), and [employment census](https://www.insee.fr/fr/statistiques/9002680). The 2023 snapshot uses 2026 commune boundaries and is served as static data in both builds. Each size benchmark is the median of communes with a published value. The population rank counts only other communes with a strictly smaller published population. Growth and unemployment use the France-excluding-Mayotte reference, and standard of living and poverty use metropolitan France.

To regenerate the snapshot, download the comparator CSV ZIP, the households complementary CSV ZIP, and the resident employment principal CSV ZIP from those source pages. Run `python3 scripts/import-insee.py comparateur_csv.zip DS_RP_MENAGES_COMP_2023_CSV_FR.zip DS_RP_EMPLOI_LR_PRINC_2023_CSV_FR.zip`.

## Eau potable et prix de l’immobilier

The drinking-water tab calls [Hub’Eau](https://www.data.gouv.fr/dataservices/hubeau-qualite-de-leau-potable) for the selected commune’s distribution networks and displays the latest published control for the chosen network. The property tab reads the latest [annual Cerema DV3F indicators](https://cerema.github.io/apifoncier/endpoints/indicateurs/) for single-house and single-apartment sales, with department figures from the same year. Both tabs fetch the source at use on the site and share only commune, department or network codes.

## BODACC

The [DILA BODACC API](https://www.bodacc.fr/pages/donnees-ouvertes-et-api/) supplies the newest commercial notices from the last 12 months. The selected commune is matched by its published name and either a postal code from API Géo or its department. The tab displays legal-entity names, notice categories, publication dates, the published judgment type and date, and registered office addresses when available. Each result links to the official notice. Registered offices matched to numbered addresses by the [Géoplateforme geocoder](https://adresse.data.gouv.fr/outils/api-doc/adresse) appear on an interactive OpenStreetMap map with links to the matching notices. Results are fetched on demand.

The optional advanced company search covers the last two years of notices across France or within the selected commune. It accepts a company name as published in the BODACC or an exact nine-digit SIREN, including grouped digits. Notice families are independently selectable, with all families except annual accounts selected by default. Results display the published activity, activity start date and notice comments when available, alongside the additional published details for sales and collective proceedings.

Selecting a notice or its map button highlights and zooms to its mapped registered offices. The map reset button returns to the overview.

## Urbanisme

The [SDES DiDo API](https://www.statistiques.developpement-durable.gouv.fr/donnees-des-permis-de-construire-et-autres-autorisations-durbanisme) supplies the latest monthly Sitadel edition for housing, other premises, development permits and demolition permits. The tab uses the selected INSEE commune code, covers authorizations granted in the last two years, and filters by permit type and recorded status. The list shows declared opening and completion dates when published. Located property addresses appear on the interactive OpenStreetMap map.

Each dossier expands to show its published project details, areas and cadastral references. It links to the official DiDo record filtered by its authorization number, type, commune and edition. The application links to published data and directs readers to the municipality for the complete file and plans.

## Marchés publics

The public works tab queries BOAMP tenders and DECP award data on demand for the previous 12 months. BOAMP notices must identify the commune in an execution-location field. The DECP filter uses the execution commune code or a postal code that can identify the commune. Awards use the works CPV division (45) and show the published amount and duration.
