# bob_lad Football Predictor Android app

This Android project is a WebView wrapper for the existing bob_lad web predictor.
It loads the public GitHub Pages site and uses the existing Cloudflare Worker API.
The existing website and backend files are not modified by this Android project.

## Build APK
The repository workflow `.github/workflows/android-apk.yml` builds a debug APK.
After the workflow completes, download the `Boblad-Football-Predictor-APK` artifact,
extract it, and install `app-debug.apk` on an Android phone.

The Cloudflare API key must remain configured as the Worker secret `SPORTAPI_KEY`.
Never put that key in this Android project or commit it to GitHub.
