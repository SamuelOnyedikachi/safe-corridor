"use client";
import { useSyncExternalStore } from "react";
import type { Box, Spot } from "@/lib/ai/copilotShared";

/** Assistant overlay UI state, persisted per browser (position, size, pin, open session, launcher edge). */
type S = { open: boolean; pinned: boolean; box: Box | null; sessionId: string | null; spot: Spot };
const KEY = "sc.copilot";
let s: S = { open: false, pinned: false, box: null, sessionId: null, spot: { edge: "right", ratio: 1 } };
let loaded = false;
const subs = new Set<() => void>();
function load() {
  if (loaded || typeof window === "undefined") return; loaded = true;
  try { const j = JSON.parse(localStorage.getItem(KEY) ?? "{}"); s = { ...s, ...j, spot: { ...s.spot, ...(j.spot ?? {}) } }; } catch { /* ignore */ }
}
export function setCopilot(p: Partial<S>) {
  load(); s = { ...s, ...p };
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ }
  subs.forEach((f) => f());
}
const sub = (f: () => void) => { load(); subs.add(f); return () => { subs.delete(f); }; };
const SERVER: S = s;
export function useCopilot() { return useSyncExternalStore(sub, () => { load(); return s; }, () => SERVER); }
