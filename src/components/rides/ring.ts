"use client";
/**
 * A loud, looping ring for ride requests. Browsers only allow sound after a tap, so `unlockRing()` is called from the
 * "Available for rides" switch; after that `startRing()` can play while the page is open. Vibration runs alongside.
 */
let ctx: AudioContext | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let wake: { release: () => Promise<void> } | null = null;

export function unlockRing() {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return false;
    ctx ??= new AC();
    void ctx.resume();
    // A silent blip finishes the unlock on iOS.
    const o = ctx.createOscillator(), g = ctx.createGain(); g.gain.value = 0.0001; o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.02);
    return true;
  } catch { return false; }
}

function burst(at: number, freq: number) {
  if (!ctx) return;
  const o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain();
  o.type = "square"; o2.type = "sine"; o.frequency.value = freq; o2.frequency.value = freq * 1.5;
  g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.9, at + 0.02); g.gain.setValueAtTime(0.9, at + 0.36); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.4);
  o.connect(g); o2.connect(g); g.connect(ctx.destination); o.start(at); o2.start(at); o.stop(at + 0.42); o2.stop(at + 0.42);
}

export function startRing() {
  if (timer) return;
  const play = () => {
    if (ctx) { void ctx.resume(); const t = ctx.currentTime + 0.05; burst(t, 880); burst(t + 0.5, 660); burst(t + 1.0, 880); burst(t + 1.5, 660); }
    try { navigator.vibrate?.([700, 250, 700, 250, 700]); } catch { /* not supported */ }
  };
  play(); timer = setInterval(play, 2600);
  try { (navigator as unknown as { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request("screen").then((w) => { wake = w; }).catch(() => {}); } catch { /* */ }
}

export function stopRing() {
  if (timer) { clearInterval(timer); timer = null; }
  try { navigator.vibrate?.(0); } catch { /* */ }
  void wake?.release().catch(() => {}); wake = null;
}

/** Registers this browser for push (asks permission on a tap). Returns false when push is unavailable. */
export async function enablePush(): Promise<boolean> {
  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return false;
    if (Notification.permission === "default" && (await Notification.requestPermission()) !== "granted") return false;
    if (Notification.permission !== "granted") return false;
    const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register("/sw.js"));
    const k = await fetch("/api/push/key").then((r) => r.json()).catch(() => ({ key: null })) as { key: string | null };
    if (!k.key) return false;
    const raw = Uint8Array.from(atob(k.key.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (k.key.length % 4)) % 4)), (c) => c.charCodeAt(0));
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw }));
    const r = await fetch("/api/push/subscribe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sub.toJSON()) });
    return r.ok;
  } catch { return false; }
}
