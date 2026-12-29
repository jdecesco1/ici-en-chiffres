# GéoBODACC for iPhone

Version 0.1.0 targets iOS 17 and later. Search for a French commune by name or postal code, browse twelve months of BODACC notices, and open the official publication. The app uses the same API Géo and BODACC public sources as the website. Searches and notices require an internet connection.

## Run and export

Open `GeoBODACC.xcodeproj` in Xcode 16 or later. Select an iPhone simulator to run without signing. For a registered iPhone, select your Apple Developer team under **Signing & Capabilities** and set a bundle identifier available to that team.

To export a development IPA, choose **Product → Archive** and then **Distribute App → Custom → Debugging**, or run this command from the `ios` folder:

```sh
./export-ipa.sh YOUR_TEAM_ID your.bundle.identifier
```

Sign in to your Apple Developer account in Xcode first. The development signing certificate and provisioning profile must be available to Xcode, and the profile must include the iPhone. The script leaves the archive and IPA under `ios/build/`. Install the IPA on a registered device via Xcode Device Hub or Apple Configurator.
