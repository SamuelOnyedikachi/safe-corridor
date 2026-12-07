"use client";
import { useEffect } from "react";
import { THEME_TOGGLE_KEY, isTypingTarget, toggleDayNight } from "@/lib/client/mapStyle";

/**
 * Global Day/Night shortcut. Mounted from the root layout so it works on every page, not only maps.
 * Ignored while typing, and when Ctrl, Meta or Alt is held (so Ctrl+S / Cmd+S still belong to the browser).
 */
export function ThemeHotkey() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.toLowerCase() !== THEME_TOGGLE_KEY) return;
      if (isTypingTarget(e.target)) return;
      e.preventDefault();
      toggleDayNight();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return null;
}
