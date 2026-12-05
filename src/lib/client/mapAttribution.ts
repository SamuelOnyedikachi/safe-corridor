"use client";
import type { IControl, Map as MlMap } from "maplibre-gl";
import { DEFAULT_ATTRIBUTION, effectiveAttribution, sanitizeAttribution } from "@/lib/map/attribution";

/**
 * Bottom-right attribution for every map: the super admin's line (Settings → Map attribution, default "CisTech Map" first,
 * then OpenFreeMap / OpenMapTiles / OpenStreetMap). Same DOM and classes as MapLibre's own control, so the existing
 * attribution styling applies unchanged. Any source attribution not already covered (e.g. Google tiles) is appended.
 */
const KEY = "sc-map-attribution";
let current = (() => { try { return typeof window !== "undefined" ? sessionStorage.getItem(KEY) ?? localStorage.getItem(KEY) : null; } catch { return null; } })() ?? DEFAULT_ATTRIBUTION;
let loading: Promise<string> | null = null;
const listeners = new Set<(html: string) => void>();

export function loadAttribution(): Promise<string> {
  if (!loading) {
    loading = fetch("/api/map/attribution", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j: { html?: string } | null) => {
      if (j && typeof j.html === "string") {
        current = effectiveAttribution(j.html);
        try { sessionStorage.setItem(KEY, current); localStorage.setItem(KEY, current); } catch { /* private mode */ }
        listeners.forEach((f) => f(current));
      }
      return current;
    }).catch(() => current);
  }
  return loading;
}

const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/\/+$/, "").toLowerCase());
const text = (html: string) => html.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/** Our line, plus any map-source attribution whose links and text it does not already contain. */
export function composeAttribution(base: string, sources: string[]): string {
  const own = effectiveAttribution(base);
  const ownHrefs = new Set(hrefs(own)), ownText = text(own);
  const extra: string[] = [];
  for (const s of sources) {
    const c = sanitizeAttribution(s);
    const t = text(c);
    if (!t) continue;
    const hs = hrefs(c);
    const covered = hs.length ? hs.every((h) => ownHrefs.has(h) || [...ownHrefs].some((o) => o.startsWith(h) || h.startsWith(o))) : ownText.includes(t.replace(/^©\s*/, ""));
    if (!covered && !extra.some((e) => text(e) === t)) extra.push(c);
  }
  return [own, ...extra].join(" | ");
}

export class CisAttributionControl implements IControl {
  private map?: MlMap;
  private el?: HTMLDetailsElement;
  private inner?: HTMLDivElement;
  private html = "";
  private onData = () => this.render();
  private onResize = () => this.compact();
  private onDrag = () => { if (this.el?.classList.contains("maplibregl-compact")) this.el.classList.remove("maplibregl-compact-show"); };
  private onLoad = (h: string) => { void h; this.render(); };

  onAdd(map: MlMap) {
    this.map = map;
    const el = document.createElement("details");
    el.className = "maplibregl-ctrl maplibregl-ctrl-attrib";
    el.setAttribute("open", "");
    const btn = document.createElement("summary");
    btn.className = "maplibregl-ctrl-attrib-button";
    btn.title = "Toggle attribution"; btn.setAttribute("aria-label", "Toggle attribution");
    btn.addEventListener("click", (e) => {
      if (!el.classList.contains("maplibregl-compact")) return;
      e.preventDefault();
      el.classList.toggle("maplibregl-compact-show");
    });
    const inner = document.createElement("div");
    inner.className = "maplibregl-ctrl-attrib-inner";
    inner.dataset.testid = "map-attribution";
    el.append(btn, inner);
    this.el = el; this.inner = inner;
    this.render(); this.compact();
    map.on("styledata", this.onData); map.on("sourcedata", this.onData); map.on("resize", this.onResize); map.on("drag", this.onDrag);
    listeners.add(this.onLoad);
    void loadAttribution();
    return el;
  }
  onRemove() {
    this.map?.off("styledata", this.onData); this.map?.off("sourcedata", this.onData); this.map?.off("resize", this.onResize); this.map?.off("drag", this.onDrag);
    listeners.delete(this.onLoad);
    this.el?.remove(); this.map = undefined;
  }
  getDefaultPosition() { return "bottom-right" as const; }

  private sources(): string[] {
    const out: string[] = [];
    try {
      const st = this.map?.getStyle();
      for (const s of Object.values(st?.sources ?? {})) { const a = (s as { attribution?: string }).attribution; if (a) out.push(a); }
    } catch { /* style not ready */ }
    return out;
  }
  private render() {
    if (!this.inner) return;
    const html = composeAttribution(current, this.sources());
    if (html === this.html) return;
    this.html = html;
    this.inner.innerHTML = html; // sanitised by sanitizeAttribution (allow-list) above
  }
  private compact() {
    if (!this.map || !this.el) return;
    const narrow = this.map.getCanvasContainer().offsetWidth <= 640;
    if (narrow && !this.el.classList.contains("maplibregl-compact")) this.el.classList.add("maplibregl-compact");
    if (!narrow) this.el.classList.remove("maplibregl-compact", "maplibregl-compact-show");
  }
}
