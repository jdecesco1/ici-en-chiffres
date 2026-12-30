# GéoBODACC for iPhone

Version 0.7.1 targets iOS 17 and later. Carte is the startup tab. Commune displays Insee figures and recent BODACC, Sitadel, BOAMP and DECP records in an inline list, with published details and source links. Full lists and filters remain available from the relevant section.

On app launch, GéoBODACC uses foreground location permission to resolve the current commune via API Géo. The device keeps the last commune and its public centre for the dashboard. Search by commune, postcode or address is available even when location access is disabled.

Commune opens with Atmo France’s three-day pollen outlook, Hub’Eau’s latest published control for the selected distribution network, and data.gouv.fr’s median sale prices and counts for houses and apartments over the ten semesters covered by the DVF edition. The property figures show the commune and department from the same dataset.

Crimes et délits follows the three local indicators. It uses the project’s bundled SSMSI July 2026 edition for physical violence outside the family, with 2025 victim counts and annual rates per 1,000 residents from 2021 to 2025. Commune and department values are shown separately, and unpublished figures are marked as unavailable.

The Carte tab shows the system location dot and a recenter control. Choose BODACC or Urbanisme to see recent published street addresses matched by IGN Géoplateforme. Each layer checks up to 30 distinct addresses, and pins use category icons and open the records and official source links. The BODACC layer checks the first two pages of commune notices.

The Travaux publics layer maps recent BOAMP notices with a published execution address matched by IGN. Street-only locations are marked as approximate. The link to the public works list also opens tenders and awards that are published only at commune level.

## Run and export

Open `GeoBODACC.xcodeproj` in Xcode 16 or later. Select an iPhone simulator to run without signing. The default bundle identifier is `com.castelstudio.geobodacc`, matching the GéoBODACC record in App Store Connect. For a registered iPhone, select the Apple Developer team for this bundle identifier under **Signing & Capabilities**.

To export a development IPA, choose **Product → Archive** and then **Distribute App → Custom → Debugging**, or run this command from the `ios` folder:

```sh
./export-ipa.sh YOUR_TEAM_ID com.castelstudio.geobodacc
```

Sign in to your Apple Developer account in Xcode first. The development signing certificate and provisioning profile must be available to Xcode, and the profile must include the iPhone. The script leaves the archive and IPA under `ios/build/`. Install the IPA on a registered device via Xcode Device Hub or Apple Configurator.
