# Travel Wrapped

Turn your Google Maps Timeline into a vertical video of your year of travel, ready for Instagram Stories, Reels or TikTok.

<!-- TODO: add docs/demo.gif (rendered from the fake data in tools/, never from real trips) -->

- A glowing route draws itself on a dark or satellite map, one colour per mode of travel (walk, bike, road, train, flight)
- The camera follows you automatically: it zooms out before a flight and back in when you land
- Trips you repeat every day (like your commute) go by fast, and new places get more screen time
- Animated counters for kilometres, countries and cities, plus city names as you reach them
- A recap at the end: total distance, times around the Earth, farthest place from home, flights, distance per mode of travel
- 1080×1920 at 30 fps, 15 to 60 seconds, saved to your gallery with a one-tap share button

Two versions, same video:

| | |
|---|---|
| **Web** (any phone, on a computer) | **https://timdrsx.github.io/travel-wrapped/** - nothing to install, runs in Chrome or Edge |
| **Android app** | APK on the [Releases](../../releases/latest) page |

## Web version (iPhone users)

1. Export your Timeline from the Google Maps app on your phone (see below) and send the file to your computer.
2. Open **https://timdrsx.github.io/travel-wrapped/**, drop the file, pick your options and click **Create video**.
3. Download the MP4 and send it back to your phone to post it.

Everything runs in your browser: the file is never uploaded. City names come from a city list bundled with the page, so the places you visited are not sent anywhere either. Only map tiles are downloaded. Works best in a recent Chrome or Edge on a computer.

## Install the Android app

1. Download the latest `TravelWrapped-vX.Y.Z.apk` from the [Releases](../../releases) page.
2. Open it on your phone and allow installs from that source when Android asks.
   Play Protect may warn you because the app is not from the Play Store: choose *Install anyway*.
3. Optional: add this repository to [Obtainium](https://github.com/ImranR98/Obtainium) to get updates automatically.

Requires Android 10 or later.

## Export your Timeline

Google now keeps Timeline data on your phone only, so the app reads the file you export:

- **Android**: Settings → Location → Location services → Timeline → *Export Timeline data*
- **iPhone**: export it from the Timeline settings in the Google Maps app, then use the web version on a computer (the iOS format is supported)

In the app: **Import Timeline.json** → pick the year → **Create video**. You can also share the file to the app straight from your file manager.

The app also reads older Google Takeout exports (`Records.json` and the monthly Semantic Location History files).

## Privacy

Your trips are processed on your phone. The app never uploads your location history. Two things do go over the network:

- **Map tiles** are downloaded for the areas shown in the video. Like any online map, the tile server sees which areas are requested.
- **City and country names** come from Android's built-in geocoder, which sends the coordinates of places you visited to the geocoding service of your phone (usually Google).

The *Don't zoom in close on my home* option (on by default) keeps the camera from zooming in close on your home and hides the dots on it.

## Build it yourself

You need JDK 17 and the Android SDK (platform 36).

```sh
./gradlew assembleDebug        # app/build/outputs/apk/debug/app-debug.apk
```

Release builds are signed with a key that is not in this repository: see the comment at the top of `app/build.gradle.kts`.

### Test data

`tools/fake_timeline.py` creates a fictional year in the same format as a real export (Paris commutes, trains to Lyon and Marseille, flights to Lisbon and New York, a road trip in Brittany), so you can try the app or make screenshots without using real trips:

```sh
python tools/fake_timeline.py Timeline.json 2026
```

### Publishing a release

Pushing a tag such as `v1.0.0` runs `.github/workflows/release.yml`, which builds a signed APK and attaches it to a new GitHub release. The workflow needs these repository secrets:

| Secret | Value |
|---|---|
| `KEYSTORE_BASE64` | the release keystore, base64-encoded |
| `STORE_PASSWORD` | keystore password |
| `KEY_ALIAS` | key alias |
| `KEY_PASSWORD` | key password |

Bump `versionCode` and `versionName` in `app/build.gradle.kts` before tagging, otherwise phones will refuse the update.

## How it works

| File | Role |
|---|---|
| `TimelineParser.kt` | Reads the export as a stream, so large files stay light on memory |
| `Planner.kt` | Builds the route and flight arcs, sets the pacing and plans a smooth camera path |
| `Renderer.kt` | Draws each frame: map tiles, neon routes, labels, counters, intro and recap |
| `Tiles.kt` | Map styles, tile cache and parallel downloads |
| `VideoEncoder.kt` | Encodes to H.264 through an EGL surface, so every frame gets an exact timestamp |
| `Generator.kt` | Runs everything in order and saves the video to the gallery |

The Android app uses no third-party libraries, only the Android SDK.

The web version in `web/` is a direct port to plain JavaScript modules with no build step: `parser.js`, `planner.js`, `renderer.js` (Canvas 2D), `tiles.js`, `geocode.js` (offline lookup in `data/cities.tsv`) and `encoder.js` (WebCodecs H.264 + [mp4-muxer](https://github.com/Vanilagy/mp4-muxer), MIT, vendored in `js/vendor/`). Pushing to `main` deploys it to GitHub Pages through `.github/workflows/pages.yml`. To run it locally:

```sh
python -m http.server 4317 --directory web     # then open http://localhost:4317/?demo=1
```

`web/data/cities.tsv` is generated from GeoNames with `tools/build_cities.py`, and `web/demo/demo-timeline.json` with `tools/fake_timeline.py`.

## Credits

Made by [timdrsx](https://github.com/timdrsx). Every video carries a small *Travel Wrapped by @timdrsx* credit.

Map data: basemaps and imagery © Esri and its data providers (HERE, Garmin, Maxar, Earthstar Geographics), © OpenStreetMap contributors. Attribution is drawn into every video.

City names in the web version: [GeoNames](https://www.geonames.org/) (CC BY 4.0). MP4 muxing: [mp4-muxer](https://github.com/Vanilagy/mp4-muxer) by Vanilagy (MIT).

Not affiliated with Google or Spotify.

## License

[MIT](LICENSE)
