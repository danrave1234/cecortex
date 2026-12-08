# CeCortex mobile app

A native Android and iOS shell (Capacitor 8) around the Cece web app. The app loads the
hosted web app's `/mobile` page, so the UI and the server API always ship together. The
native layer adds the microphone permission and, on Android, an in-app updater.

| Platform | Status |
| --- | --- |
| Android | Built and released through GitHub Releases. Updates itself. |
| iOS | Project included (`ios/`, Swift Package Manager). Needs a Mac with Xcode and an Apple developer account to build; distributed through TestFlight or the App Store, which also handle its updates. |

## Install on an Android phone

1. On the phone, open the repository's **Releases** page on GitHub and download the latest
   `cecortex-<version>.apk`.
2. Open the file. Android asks once to allow installs from the browser or file manager you used.
3. Install, open CeCortex and allow the microphone when asked.

Later versions arrive inside the app (below). There is no need to download from GitHub again.

## How in-app updates work

- On launch, and from **Settings > Check for updates**, the app reads `update.json` from the
  latest GitHub release. It holds the version, the APK address and the APK's SHA-256.
- If the release is newer, the app offers it. **Update** downloads it into the app's own storage
  and shows progress; **Later** hides the launch prompt for that version for a day.
- **Nothing is downloaded twice.** A finished download is kept until that version is installed,
  so if the user backs out of the system installer, the next offer says *Update ready* and
  installs at once. An interrupted or cancelled download continues from where it stopped.
- The APK is only handed to Android after its SHA-256 matches `update.json`, and the manifest
  may only point at this repository's release downloads. Android also refuses an update that is
  not signed with the same key as the installed app.
- Android always shows its own install confirmation; an app cannot install silently. The first
  update also asks the user to allow CeCortex to install apps.
- Debug builds never update themselves: they are signed with the debug key, so a release APK
  could not replace them.

Code: `android/app/src/main/java/com/cecortex/app/update/`. The download logic is plain Java
and covered by unit tests against a local HTTP server (`./gradlew testDebugUnitTest`).

## Publish a release (Android)

One-time setup:

1. Create the signing key on your own machine and keep a backup. Losing it means users must
   uninstall and reinstall to get later versions.

   ```
   keytool -genkeypair -v -keystore cecortex-release.jks -alias cecortex -keyalg RSA -keysize 4096 -validity 10000
   ```

2. In GitHub, **Settings > Secrets and variables > Actions**, add:
   - secret `CECORTEX_ANDROID_KEYSTORE_BASE64`: the keystore file, base64-encoded
     (PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("cecortex-release.jks"))`)
   - secrets `CECORTEX_ANDROID_KEYSTORE_PASSWORD`, `CECORTEX_ANDROID_KEY_ALIAS`, `CECORTEX_ANDROID_KEY_PASSWORD`
   - variable `CECORTEX_APP_URL`: the public https address of the web app's mobile page,
     for example `https://app.example.com/mobile`

Each release: push a tag `android-v<major>.<minor>.<patch>`, for example
`git tag -a android-v0.2.0 -m "Faster wake word" && git push origin android-v0.2.0`. The
workflow `.github/workflows/mobile-release.yml` runs the unit tests, builds and signs the APK,
writes `update.json` (the tag message becomes the update notes) and publishes the release.
Minor and patch go up to 99; the Android version code is `major*10000 + minor*100 + patch`.

## Develop locally

Needs JDK 21 and the Android SDK (Android Studio provides both).

```
pnpm install
pnpm --filter @cecortex/web dev -- --port 3210   # the web app
adb reverse tcp:3210 tcp:3210                    # let the phone or emulator reach it as localhost
pnpm --filter @cecortex/mobile sync:android      # copy config into the Android project
pnpm --filter @cecortex/mobile open:android      # open in Android Studio and run
```

Without `CECORTEX_APP_URL` the app loads `http://localhost:3210/mobile`. Through
`adb reverse` that is this machine's dev server, and because it is localhost the microphone
works and the API accepts the requests as local development. Run `adb reverse` again after
the emulator or phone reconnects. Release builds refuse plain http.

## The phone screen

The app opens `/mobile`, a screen made for phones rather than a copy of the desktop console
(`apps/web/src/components/mobile/CeceMobileApp.tsx`). It fits any phone size, tablets and
landscape, keeps clear of notches and gesture bars, and closes sheets with Android's back
gesture. Voice behaviour is shared with the desktop through `useCeceConversation`.

Permissions are asked when they are needed and explained first:
- **Microphone:** on first launch, with what it is for and a "Not now, I'll type" choice; again
  when the user taps the microphone. If Android will no longer ask, the app offers its settings
  page. Typing always works without it.
- **Install updates:** only when an update is about to be installed (see above).
- "Hey Cece" listening is off by default on phones, because it keeps the microphone busy; it
  can be turned on in Settings.

Capacitor is pinned to 8.x because Capacitor 9 needs Node 24; the repository runs on Node 22.
