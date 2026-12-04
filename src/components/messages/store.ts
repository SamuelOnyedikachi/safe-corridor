"use client";
import { useSyncExternalStore } from "react";
import { SOUND_KEY } from "@/lib/theme";

/**
 * Messages hub state shared by the top-bar button (re-rendered on every page) and the drawer (mounted once in the root
 * layout). One realtime connection per tab: WebSocket /ws/messages, falling back to SSE /api/messages/stream.
 */
type S = { enabled: boolean; unread: number; open: boolean; threadId: string | null; muted: boolean; conn: "off" | "ws" | "sse"; tick: number; lastThread: string | null };
let s: S = { enabled: false, unread: 0, open: false, threadId: null, muted: false, conn: "off", tick: 0, lastThread: null };
const subs = new Set<() => void>();
const set = (p: Partial<S>) => { s = { ...s, ...p }; subs.forEach((f) => f()); };

let started = false, ws: WebSocket | null = null, es: EventSource | null = null, wsFails = 0;

function chime() {
  if (s.muted || typeof window === "undefined") return;
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx(); const t = ctx.currentTime;
    for (const [i, f] of [880, 1318.5].entries()) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
      const at = t + i * 0.12;
      g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.18, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.35);
      o.start(at); o.stop(at + 0.4);
    }
    setTimeout(() => ctx.close().catch(() => {}), 900);
  } catch { /* audio blocked until the user interacts; the badge still updates */ }
}

function onEvent(j: { type?: string; unread?: number; incoming?: boolean; threadId?: string | null }) {
  if (typeof j.unread === "number") set({ unread: j.unread });
  if (j.type === "message") { set({ tick: s.tick + 1, lastThread: j.threadId ?? null }); if (j.incoming) chime(); }
}

function sse() {
  if (es) return;
  es = new EventSource("/api/messages/stream");
  set({ conn: "sse" });
  es.onmessage = (e) => { try { onEvent(JSON.parse(e.data)); } catch { /* ignore */ } };
  es.onerror = () => { /* EventSource reconnects by itself */ };
}
function connect() {
  if (typeof WebSocket === "undefined" || wsFails >= 2) return sse();
  let opened = false;
  try { ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/messages`); } catch { wsFails = 9; return sse(); }
  // Some proxies (and `next start` without server.ts) leave the upgrade hanging: fall back to SSE after 4 s.
  const guard = setTimeout(() => { if (!opened && ws) { wsFails = 9; const w = ws; ws = null; w.onclose = null; try { w.close(); } catch { /* ignore */ } sse(); } }, 4000);
  ws.onopen = () => { clearTimeout(guard); opened = true; wsFails = 0; set({ conn: "ws" }); };
  ws.onmessage = (e) => { try { onEvent(JSON.parse(String(e.data))); } catch { /* ignore */ } };
  ws.onclose = (e) => { clearTimeout(guard); ws = null; if (e.code === 4401) { set({ enabled: false, conn: "off" }); return; } if (!opened) wsFails++; setTimeout(connect, opened ? 1500 : 300); };
}

export const messages = {
  enable() {
    if (started || typeof window === "undefined") return;
    started = true;
    let muted = false; try { muted = localStorage.getItem(SOUND_KEY) === "off"; } catch { /* ignore */ }
    set({ enabled: true, muted });
    // Connect only when this account really has a messages inbox (the live map shows the button to every signed-in user).
    fetch("/api/messages", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (j?.ok) { set({ unread: j.unread }); connect(); } else set({ enabled: false });
    }).catch(() => set({ enabled: false }));
  },
  toggle() { set({ open: !s.open }); },
  open(threadId: string | null = null) { set({ open: true, threadId }); },
  close() { set({ open: false }); },
  setThread(threadId: string | null) { set({ threadId }); },
  setUnread(n: number) { set({ unread: n }); },
  setMuted(m: boolean) {
    set({ muted: m });
    try { localStorage.setItem(SOUND_KEY, m ? "off" : "on"); } catch { /* ignore */ }
    fetch("/api/me/prefs", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ sound: !m }) }).catch(() => {});
  },
  testSound: chime,
};

const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export function useMessages() { return useSyncExternalStore(sub, () => s, () => s); }
