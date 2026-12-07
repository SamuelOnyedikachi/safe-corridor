"use client";
import { Globe, Moon, Sun } from "lucide-react";
import { THEME_TOGGLE_KEY, setMapStyle, setMarkers, useMapPrefs } from "@/lib/client/mapStyle";
import type { MapStyle } from "@/lib/theme";

const OPTS: { id: MapStyle; label: string; hint: string; Icon: typeof Moon }[] = [
  { id: "dark", label: "Night", hint: "Dark site", Icon: Moon },
  { id: "light", label: "Day", hint: "Light site", Icon: Sun },
  { id: "osm", label: "OSM", hint: "Light site, public tiles", Icon: Globe },
];

/** Map style (which also sets the site theme) and the control room's marker style. Saved on this device and your account. */
export function Appearance() {
  const p = useMapPrefs();
  return (
    <div className="grid gap-3" data-testid="appearance">
      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Map style and site theme">
        {OPTS.map(({ id, label, hint, Icon }) => (
          <button key={id} type="button" role="radio" aria-checked={p.style === id} onClick={() => setMapStyle(id)}
            className={`sc-lift rounded-xl p-3 text-left ring-1 transition ${p.style === id ? "bg-mint/12 ring-mint/50" : "bg-fg/5 ring-line hover:bg-fg/10"}`}>
            <span className="sc-ico" data-on={p.style === id ? "true" : undefined}><Icon /></span>
            <span className="mt-2 block text-sm font-semibold">{label}</span><span className="block text-[11px] text-snow/50">{hint}</span>
          </button>
        ))}
      </div>
      <p className="text-[11px] text-snow/50">Press <kbd className="rounded bg-fg/10 px-1 font-semibold text-snow/70">{THEME_TOGGLE_KEY.toUpperCase()}</kbd> on any page to switch Day and Night, as long as you are not typing.</p>
      <label className="flex items-center justify-between gap-3 rounded-xl bg-fg/5 px-3 py-2.5 text-sm ring-1 ring-line">
        <span>Realistic map markers</span>
        <input type="checkbox" checked={p.markers === "realistic"} onChange={(e) => setMarkers(e.target.checked ? "realistic" : "symbol")} className="h-4 w-4 accent-[var(--color-mint)]" />
      </label>
    </div>
  );
}
