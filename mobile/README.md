# Safe Corridor mobile (Flutter scaffold)

One app, three modes picked from the signed-in account's roles:

| Mode | Who | What |
|---|---|---|
| Driver | `driver` role | Active trip, GPS sent to `/api/driver/fix` with an offline queue (batches of up to 200), silent panic with a 10-second cancel window, cancel/duress PIN, control-room messages and proximity alerts that need **Acknowledge** |
| Boarding agent | `park_clerk` / `owner_admin` | Today's trips, masked manifest, add passenger (NIN optional), scan ticket QR to board |
| Passenger | any other account | Tickets matched by the account phone, boarding QR, silent SOS while the trip is on the road |

The web PWAs at `/app/driver`, `/app/agent`, `/app/passenger`, `/app/agency` and `/app/park` do the same in a browser and are the tested path. **This Flutter app is a scaffold: `flutter analyze` is clean and `flutter test` passes (Flutter 3.27.1), but it has not been run on a phone or emulator.**

## API

All calls send `Authorization: Bearer <token>`. The token is an ordinary 12-hour session from `POST /api/mobile/login` (`{identifier, password, code?}`; the same rate limits and two-step codes as the website; accounts with a temporary password must change it on the website first). The server applies the same permission checks as the website.

| Endpoint | Use |
|---|---|
| `POST /api/mobile/login`, `POST /api/mobile/logout`, `GET /api/mobile/me` | Session |
| `POST /api/driver/fix` (`{lat,lon,speed,heading,at}` or `{fixes:[…]}`), `POST /api/driver/panic`, `POST /api/driver/cancel` (`{pin}`), `GET/POST /api/driver/messages` (`{ack:id}` / `{body}`) | Driver |
| `GET /api/mobile/agent/trips`, `GET/POST /api/mobile/agent/trips/:id/passengers`, `POST /api/mobile/scan` (`{raw, mode:"board"\|"disembark"}`) | Boarding agent / destination park |
| `GET /api/mobile/passenger/tickets`, `POST /api/ticket/sos` | Passenger |
| `wss://<host>/ws/live` with the bearer header | Live control-room feed (staff only) |

## Run

```bash
cd mobile
flutter create . --platforms=android,ios --project-name safecorridor_mobile   # generates android/ and ios/ once
flutter pub get
flutter run --dart-define=SC_BASE_URL=https://sc.collab.name.ng
```

Platform settings to add after `flutter create`:

- Android `AndroidManifest.xml`: `ACCESS_FINE_LOCATION`, `ACCESS_BACKGROUND_LOCATION`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION`, `CAMERA`, `INTERNET`. Background GPS needs a foreground service (e.g. `geolocator`'s `AndroidSettings(foregroundNotificationConfig: …)`).
- iOS `Info.plist`: `NSLocationWhenInUseUsageDescription`, `NSLocationAlwaysAndWhenInUseUsageDescription`, `NSCameraUsageDescription`, and `UIBackgroundModes` → `location`.

The `mobile/` folder is in `.dockerignore`, so it never enters the server image.
