/** While the map replay is on, every live layer is switched off on both maps, and comes back on "Back to live". */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { isControlLiveLayer, isHomeLiveLayer } from "@/lib/replay/liveLayers";

const read = (f: string) => fs.readFileSync(f, "utf8");
const idsIn = (f: string) => [...new Set([...read(f).matchAll(/(?:id: |id: ")("?)(sc-[a-z-]+)"/g)].map((m) => m[2]))];

describe("replay hides the live layers", () => {
  const control = idsIn("src/components/MapView.tsx");
  const home = idsIn("src/components/live/LiveHome.tsx");

  it("control room: vehicles, clusters, leaders, hover chevron, live route lines, incidents, advisories are hidden", () => {
    for (const id of ["sc-vehicles", "sc-vehicle-labels", "sc-vehicles-clusters", "sc-vehicles-cluster-label", "sc-vehicles-leaders", "sc-veh-hover",
      "sc-route-line", "sc-route-band", "sc-points", "sc-pt-icons", "sc-pt-amb", "sc-point-labels", "sc-shape-fill", "sc-shape-line", "sc-shape-pt",
      "sc-corridor-fill", "sc-corridor-line", "sc-corridor-label", "sc-lines", "sc-lines-dash", "sc-draft-line", "sc-draft-pt"]) {
      expect(control, id).toContain(id);
      expect(isControlLiveLayer(id), id).toBe(true);
    }
  });
  it("control room: static parks, landmarks and FRSC corridors stay", () => {
    for (const id of ["sc-park-bldg", "sc-lm", "sc-lm-sel", "sc-frsc-band", "sc-frsc-line", "sc-frsc-label"]) expect(isControlLiveLayer(id), id).toBe(false);
  });
  it("home map: vehicles, ambulances, geofences, advisories, selected trip and the live route lines are hidden; parks stay", () => {
    for (const id of ["sc-veh", "sc-veh-label", "sc-veh-clusters", "sc-veh-leaders", "sc-veh-sel", "sc-amb", "sc-gf-fill", "sc-adv-fill", "sc-sel-done", "sc-sel-todo", "sc-routes"]) {
      expect(home, id).toContain(id);
      expect(isHomeLiveLayer(id), id).toBe(true);
    }
    for (const id of ["sc-parks", "sc-parks-label", "sc-me"]) expect(isHomeLiveLayer(id), id).toBe(false);
  });
  it("never hides the replay's own layers", () => {
    for (const id of ["rp-veh", "rp-veh-clusters", "rp-trail", "rp-inc", "rp-zone-fill"]) { expect(isControlLiveLayer(id)).toBe(false); expect(isHomeLiveLayer(id)).toBe(false); }
  });
  it("both pages use the shared sets, and the control room stops driving during replay", () => {
    expect(read("src/app/control/ControlRoom.tsx")).toContain("const HIDE_LIVE = isControlLiveLayer;");
    expect(read("src/app/control/ControlRoom.tsx")).toContain("glide={!replaying}");
    expect(read("src/components/live/LiveHome.tsx")).toContain("const HIDE_LIVE = isHomeLiveLayer;");
  });
  it("the replay layer retries adding its layers and puts hidden layers back as they were", () => {
    const r = read("src/components/replay/ReplayLayer.tsx");
    expect(r).toContain('m.on("idle", tryAdd)');
    expect(r).toContain('m.off("idle", tryAdd)');
    expect(r).toContain('m.setLayoutProperty(id, "visibility", was === "none" ? "none" : "visible")');
  });
});
