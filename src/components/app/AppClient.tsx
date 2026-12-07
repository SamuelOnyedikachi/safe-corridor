"use client";
import { useEffect, useState } from "react";
import { Moon, Sun, WifiOff } from "lucide-react";
import { THEME_TOGGLE_KEY, useMapStyle } from "@/lib/client/mapStyle";

/** Day/night switch for the role apps. It is the same setting as the map style on the main platform (Day = light, Night = dark). */
export function ThemeToggle({ variant = "icon" }: { variant?: "icon" | "row" }) {
  const [style, setStyle] = useMapStyle();
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const dark = !ready || style === "dark";
  const flip = () => setStyle(dark ? "light" : "dark");
  if (variant === "row") {
    const seg = (on: boolean) => `inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${on ? "bg-mint text-[color:var(--sc-on-mint)] shadow-sm" : "text-snow/60 hover:text-snow"}`;
    return (
      <div className="flex w-full items-center gap-3 px-4 py-3" data-testid="app-theme-row">
        <span className="sc-ico" aria-hidden>{dark ? <Moon /> : <Sun />}</span>
        <span className="min-w-0 flex-1 text-sm font-medium">Appearance</span>
        <span role="radiogroup" aria-label="Appearance" className="inline-flex shrink-0 gap-0.5 rounded-xl bg-fg/[0.06] p-0.5 ring-1 ring-fg/10">
          <button type="button" role="radio" aria-checked={dark} onClick={() => setStyle("dark")} className={seg(dark)}><Moon className="h-3.5 w-3.5" aria-hidden />Night</button>
          <button type="button" role="radio" aria-checked={!dark} onClick={() => setStyle("light")} className={seg(!dark)}><Sun className="h-3.5 w-3.5" aria-hidden />Day</button>
        </span>
      </div>
    );
  }
  return (
    <button type="button" onClick={flip} aria-label={dark ? "Switch to day theme" : "Switch to night theme"} title={dark ? `Day theme (${THEME_TOGGLE_KEY.toUpperCase()})` : `Night theme (${THEME_TOGGLE_KEY.toUpperCase()})`} data-testid="app-theme"
      className="grid h-10 w-10 place-items-center rounded-xl text-snow/70 transition hover:bg-fg/8 hover:text-snow active:scale-95">
      {dark ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
    </button>
  );
}

/** Shown while the phone has no signal. Location fixes and alerts are queued on the phone and sent when it comes back. */
export function OfflineBanner() {
  const [off, setOff] = useState(false);
  useEffect(() => {
    const up = () => setOff(!navigator.onLine);
    up(); addEventListener("online", up); addEventListener("offline", up);
    return () => { removeEventListener("online", up); removeEventListener("offline", up); };
  }, []);
  if (!off) return null;
  return (
    <div role="status" data-testid="app-offline" className="flex items-center gap-2.5 rounded-xl bg-amber/12 px-3 py-2.5 text-sm text-amber ring-1 ring-amber/30">
      <WifiOff className="h-4 w-4 shrink-0" aria-hidden />
      <span>No signal. Your updates are saved and sent when it returns.</span>
    </div>
  );
}
