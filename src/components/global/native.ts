"use client";
/**
 * Bridge to the Safe Corridor Android/iOS app (Capacitor shell loading this site). In a normal browser every helper is a
 * no-op. The app's background service reads the switches from /api/native/config, so the page only asks it to re-sync.
 */
type ScPlugin = { sync: () => Promise<unknown>; status?: () => Promise<{ tracking: boolean }> };
type Cap = { isNativePlatform?: () => boolean; getPlatform?: () => string; Plugins?: { SafeCorridor?: ScPlugin } };

const cap = (): Cap | null => (typeof window === "undefined" ? null : ((window as unknown as { Capacitor?: Cap }).Capacitor ?? null));

/** The app plugin, or null in a browser. */
export function nativeApp(): ScPlugin | null {
  const c = cap();
  return c?.isNativePlatform?.() && c.Plugins?.SafeCorridor ? c.Plugins.SafeCorridor : null;
}

export const nativePlatform = (): "android" | "ios" | null => {
  const p = nativeApp() ? cap()?.getPlatform?.() : null;
  return p === "android" || p === "ios" ? p : null;
};

/** Ask the app to re-read the switches (location, Wi-Fi, nearby phones, ride ringing). */
export function nativeSync() {
  nativeApp()?.sync().catch(() => {});
}
