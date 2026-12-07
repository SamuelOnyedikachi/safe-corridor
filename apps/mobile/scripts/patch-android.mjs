#!/usr/bin/env node
/**
 * Run after `npx cap add android` (and after `cap sync`): copies the Safe Corridor native code into the generated
 * project, adds permissions, the background service, the ride ring screen and Google Play location services. Idempotent.
 */
import { cpSync, existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const app = join(root, "android", "app");
if (!existsSync(app)) { console.error("android/ not found. Run `npx cap add android` first."); process.exit(1); }

// 1. Java sources (replaces the generated MainActivity).
const dest = join(app, "src", "main", "java", "ng", "name", "collab", "sc");
mkdirSync(dest, { recursive: true });
cpSync(join(root, "native", "android", "ng", "name", "collab", "sc"), dest, { recursive: true });

// 2. Manifest: permissions + components.
const mf = join(app, "src", "main", "AndroidManifest.xml");
let m = readFileSync(mf, "utf8");
const perms = [
  "android.permission.INTERNET", "android.permission.ACCESS_FINE_LOCATION", "android.permission.ACCESS_COARSE_LOCATION",
  "android.permission.ACCESS_BACKGROUND_LOCATION", "android.permission.FOREGROUND_SERVICE", "android.permission.FOREGROUND_SERVICE_LOCATION",
  "android.permission.ACTIVITY_RECOGNITION", "com.google.android.gms.permission.ACTIVITY_RECOGNITION",
  "android.permission.ACCESS_WIFI_STATE", "android.permission.CHANGE_WIFI_STATE",
  "android.permission.POST_NOTIFICATIONS", "android.permission.USE_FULL_SCREEN_INTENT", "android.permission.VIBRATE", "android.permission.WAKE_LOCK",
];
const ble = [
  '<uses-permission android:name="android.permission.BLUETOOTH" android:maxSdkVersion="30" />',
  '<uses-permission android:name="android.permission.BLUETOOTH_ADMIN" android:maxSdkVersion="30" />',
  '<uses-permission android:name="android.permission.BLUETOOTH_SCAN" android:usesPermissionFlags="neverForLocation" tools:targetApi="s" />',
  '<uses-permission android:name="android.permission.BLUETOOTH_ADVERTISE" />',
  '<uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />',
  '<uses-feature android:name="android.hardware.bluetooth_le" android:required="false" />',
];
if (!m.includes("xmlns:tools")) m = m.replace("<manifest ", '<manifest xmlns:tools="http://schemas.android.com/tools" ');
const add = [...perms.filter((p) => !m.includes(`"${p}"`)).map((p) => `<uses-permission android:name="${p}" />`), ...ble.filter((l) => !m.includes(l.split('"')[1]))];
if (add.length) m = m.replace("</manifest>", `    ${add.join("\n    ")}\n</manifest>`);
const comps = `
        <service android:name=".TrackingService" android:exported="false" android:foregroundServiceType="location" />
        <receiver android:name=".ActivityReceiver" android:exported="false" />
        <activity android:name=".RingActivity" android:exported="false" android:showWhenLocked="true" android:turnScreenOn="true"
            android:launchMode="singleTop" android:excludeFromRecents="true" android:taskAffinity="ng.name.collab.sc.ring" android:theme="@android:style/Theme.DeviceDefault.NoActionBar" />
`;
if (!m.includes(".TrackingService")) m = m.replace("</application>", `${comps}    </application>`);
writeFileSync(mf, m);

// 3. Google Play services (fused location + Activity Recognition).
const gradle = join(app, "build.gradle");
let g = readFileSync(gradle, "utf8");
if (!g.includes("play-services-location")) g = g.replace(/dependencies\s*\{/, (d) => `${d}\n    implementation "com.google.android.gms:play-services-location:21.3.0"`);
if (!g.includes("buildConfig true")) g = g.replace(/android\s*\{/, (a) => `${a}\n    buildFeatures { buildConfig true }`);
writeFileSync(gradle, g);
// 4. Android 8.0+ (java.time, notification channels).
const vars = join(root, "android", "variables.gradle");
if (existsSync(vars)) writeFileSync(vars, readFileSync(vars, "utf8").replace(/minSdkVersion = \d+/, (x) => (Number(x.split("= ")[1]) < 26 ? "minSdkVersion = 26" : x)));
console.log("Safe Corridor native code patched into android/.");
