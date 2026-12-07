# Safe Corridor app (Android, iOS)

A Capacitor shell that opens **https://sc.collab.name.ng** (same accounts, same pages, updates without a store release) and
adds what a browser tab cannot do:

| Feature | How | Switch on the site |
|---|---|---|
| Ride memory with the screen off | Foreground service (type `location`), fused location every ~10 s, sent to `/api/movement/points` every 30 s | My rides → Location |
| Walking vs riding | Activity Recognition transitions → `/api/native/activity` | My rides → Motion |
| Wi-Fi nearby (Android only) | At most 4 scans per 2 minutes, BSSID + signal + location → `/api/native/wifi`. The server stores a salted HMAC of the BSSID; the network name (SSID) is never sent | My rides → Wi-Fi nearby |
| Nearby phones | Bluetooth LE: advertises a random 8-byte ID that the server rotates every 15 minutes (`/api/native/ble/token`) and reports other Safe Corridor IDs seen (`/api/native/ble`) | My rides → Nearby phones |
| Ride requests ring like a call | Drivers with **Available for rides** on: the service polls `/api/rides/driver/offer` every 4 s and shows a high-priority, full-screen notification (channel "Ride requests", ringtone, insistent, vibration) that opens a lock-screen Accept / Decline screen with the 30 s countdown | Driver app → Available for rides |

All switches live on the single consent screen on the site; the app reads them from `/api/native/config` (every 5 minutes
and whenever the page calls `SafeCorridor.sync()`) and stops its background service when they are all off. It signs in
with the WebView's own session cookie; no password or token is stored by the native code.

## Build on Windows (Android Studio)

1. Install **Node.js 20+** and **Android Studio** (Koala or newer). In Android Studio: *More Actions → SDK Manager*, install
   Android SDK 35 and Build-Tools. Android Studio ships its own JDK 17/21, which is what Gradle needs.
2. Open *PowerShell* in this folder (`apps\mobile`):
   ```powershell
   npm install
   npm run android:add      # npx cap add android, then copies our native code and permissions in
   npm run android:open     # opens the android\ project in Android Studio
   ```
   If Android Studio is not found, set it once: `$env:CAPACITOR_ANDROID_STUDIO_PATH="C:\Program Files\Android\Android Studio\bin\studio64.exe"`.
3. Let Gradle sync, plug in a phone with USB debugging on (or start an emulator), press **Run ▶**.
4. Release build: *Build → Generate Signed App Bundle / APK*, create a keystore (keep it safe, outside the repo), choose
   **release**. Upload the `.aab` to Google Play.
5. After pulling changes to `native/` or `capacitor.config.json`, run `npm run android:sync`.

`android/` is generated and ignored by git; everything we own is in `native/android/`, `scripts/patch-android.mjs`,
`capacitor.config.json` and `www/` (the offline screen).

### Phone settings to check

- Location: **Allow all the time** (Android 11+ asks in system settings; the site tells the user when only "while using").
- Notifications on; on Android 14+ also *Settings → Apps → Safe Corridor → Full-screen notifications*.
- Battery: set the app to **Unrestricted** on phones with aggressive battery savers (Tecno, Infinix, itel, Xiaomi, Samsung).

### Google Play notes

- Background location, Activity Recognition and full-screen intents each need a declaration in Play Console with the
  in-app explanation (ride memory, lost-item recovery, ride requests for drivers).
- Wi-Fi scanning is throttled by Android itself (4 scans / 2 min in the foreground, fewer in the background).

## iOS

`npm run ios:add` creates the Xcode project (needs a Mac). Same shell and site; the native background service above is
Android-only code, so on iOS ride memory runs while the app is open, Bluetooth needs a Swift port of the service, ride
requests rely on web push, and **Wi-Fi scanning is not possible** (iOS gives apps no access to nearby networks). The
Wi-Fi switch is hidden on iOS.

## Not verified

The Java code has not been compiled or run on a phone here (no JDK/Android SDK in the build box). `cap add android` and
the patch script were run and produce the expected manifest and Gradle changes.
