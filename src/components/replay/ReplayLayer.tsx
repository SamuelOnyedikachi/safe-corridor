"use client";
/**
 * Draws the replay frame on a MapLibre map: vehicles moving along their trails, incidents and zone events at their times,
 * geofences as they were (by revision), and advisories / risk zones in force. While replay is on, the live layers named in
 * `hide` are switched off; they come back on "Back to live". Hover cards use the shared hover host.
 */
import { useEffect, useRef } from "react";
import type { Map as MlMap, GeoJSONSource, LngLatBoundsLike } from "maplibre-gl";
import { ensureVehicleImages, mapVehicleIconId, mapVehicleLabel } from "@/components/live/icons";
import { ensureEntityImages, entityImageId } from "@/lib/map/entityIcons";
import { registerHoverSource, hoverVehicle, hoverIncident, hoverGeofence, hoverAdvisory, hoverGeneric } from "@/lib/map/hover";
import { EVENT_VISIBLE_MS, PULSE_MS, frameAt, fmtClock, trailAt, type Frame } from "@/lib/replay/core";
import { getReplay, subscribeReplay } from "@/lib/client/replayStore";
import { EVENT_LABEL, OUTCOME_LABEL } from "@/lib/geofence/labels";
import { layoutVehicles, projectorFromMap, clusterFeatures, leaderFeatures, clusterFromProps, clusterCamera, clusterCirclePaint, clusterLabelLayout, leaderLinePaint } from "@/lib/map/vehicleLayout";

const SRC = ["rp-zones", "rp-ov", "rp-trail", "rp-veh", "rp-veh-leaders", "rp-veh-clusters", "rp-ze", "rp-inc"] as const;
export const REPLAY_LAYERS = ["rp-zone-fill", "rp-zone-line", "rp-zone-focus", "rp-ov-fill", "rp-ov-line", "rp-ov-road", "rp-trail", "rp-ze-ring", "rp-ze", "rp-inc-pulse", "rp-inc", "rp-veh-leaders", "rp-veh", "rp-veh-label", "rp-veh-clusters", "rp-veh-cluster-label", "rp-zone-label"] as const;
const HOVER_LAYERS = ["rp-veh", "rp-veh-clusters", "rp-veh-cluster-label", "rp-inc", "rp-ze", "rp-zone-fill", "rp-ov-fill", "rp-ov-road"] as const;
const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features });
const STATE_LABEL: Record<string, string> = { departed: "On the road", boarding: "Boarding", arrived: "Arrived", scheduled: "Scheduled", cancelled: "Cancelled" };

export default function ReplayLayer({ map, hide, dark }: { map: MlMap | null; hide: (id: string) => boolean; dark: boolean }) {
  const frameRef = useRef<Frame | null>(null);
  const hideRef = useRef(hide); hideRef.current = hide;

  useEffect(() => {
    if (!map) return;
    const m = map;
    let staticKey = "", lastDraw = 0, fitted = false, disposed = false;
    const hidden = new Set<string>();
    const before = new Map<string, unknown>();

    const hideLive = () => {
      for (const l of m.getStyle()?.layers ?? []) {
        if (l.id.startsWith("rp-") || !hideRef.current(l.id)) continue;
        if (m.getLayoutProperty(l.id, "visibility") !== "none") {
          if (!hidden.has(l.id)) before.set(l.id, l.layout?.visibility);
          m.setLayoutProperty(l.id, "visibility", "none"); hidden.add(l.id);
        }
      }
    };
    const showLive = () => {
      for (const id of hidden) {
        if (!m.getLayer(id)) continue;
        const was = before.get(id);
        // Put back what the layer had before replay (usually the default, i.e. visible).
        m.setLayoutProperty(id, "visibility", was === "none" ? "none" : "visible");
      }
      hidden.clear(); before.clear();
    };

    const add = () => {
      if (!m.isStyleLoaded() && !m.getStyle()) return;
      ensureVehicleImages(m);
      ensureEntityImages(m, { dark });
      for (const id of SRC) if (!m.getSource(id)) m.addSource(id, { type: "geojson", data: fc([]) });
      const halo = dark ? "#07101F" : "#ffffff", ink = dark ? "#E8EEF6" : "#14213A";
      const L = (spec: Parameters<MlMap["addLayer"]>[0]) => { if (!m.getLayer(spec.id)) m.addLayer(spec); };
      L({ id: "rp-zone-fill", type: "fill", source: "rp-zones", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": ["get", "color"], "fill-opacity": ["case", ["==", ["get", "focus"], 1], 0.16, 0.08] } });
      L({ id: "rp-zone-line", type: "line", source: "rp-zones", filter: ["==", ["geometry-type"], "Polygon"], paint: { "line-color": ["get", "color"], "line-width": 1.3, "line-opacity": 0.85, "line-dasharray": [3, 2] } });
      L({ id: "rp-zone-focus", type: "line", source: "rp-zones", filter: ["all", ["==", ["geometry-type"], "Polygon"], ["==", ["get", "focus"], 1]], paint: { "line-color": ["get", "color"], "line-width": 3, "line-opacity": 0.95 } });
      L({ id: "rp-ov-fill", type: "fill", source: "rp-ov", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": ["get", "color"], "fill-opacity": 0.09 } });
      L({ id: "rp-ov-line", type: "line", source: "rp-ov", filter: ["==", ["geometry-type"], "Polygon"], paint: { "line-color": ["get", "color"], "line-width": 1.2, "line-dasharray": [2, 2] } });
      L({ id: "rp-ov-road", type: "line", source: "rp-ov", filter: ["==", ["geometry-type"], "LineString"], layout: { "line-cap": "round" }, paint: { "line-color": ["get", "color"], "line-width": 3.5, "line-opacity": 0.85 } });
      L({ id: "rp-trail", type: "line", source: "rp-trail", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["interpolate", ["linear"], ["zoom"], 5, 1.2, 10, 2.6], "line-opacity": ["case", ["==", ["get", "stale"], 1], 0.2, 0.45] } });
      L({ id: "rp-ze-ring", type: "circle", source: "rp-ze", paint: { "circle-radius": ["+", 6, ["*", 16, ["get", "pulse"]]], "circle-color": "transparent", "circle-stroke-color": ["get", "color"], "circle-stroke-width": 2, "circle-stroke-opacity": ["*", 0.9, ["get", "pulse"]] } });
      L({ id: "rp-ze", type: "circle", source: "rp-ze", paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 5, 4, 11, 6.5], "circle-color": ["get", "color"], "circle-opacity": ["get", "fade"], "circle-stroke-color": halo, "circle-stroke-width": 1.5, "circle-stroke-opacity": ["get", "fade"] } });
      L({ id: "rp-inc-pulse", type: "circle", source: "rp-inc", filter: ["==", ["get", "fresh"], 1], paint: { "circle-radius": ["+", 10, ["*", 22, ["get", "pulse"]]], "circle-color": "#E5484D", "circle-opacity": ["*", 0.28, ["-", 1, ["get", "pulse"]]] } });
      L({ id: "rp-inc", type: "symbol", source: "rp-inc", layout: { "icon-image": ["get", "icon"], "icon-anchor": "bottom", "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-size": ["interpolate", ["linear"], ["zoom"], 5, 0.75, 10, 0.95] }, paint: { "icon-opacity": ["case", ["==", ["get", "phase"], "open"], 1, 0.8] } });
      L({ id: "rp-veh-leaders", type: "line", source: "rp-veh-leaders", paint: leaderLinePaint as never });
      L({ id: "rp-veh", type: "symbol", source: "rp-veh", layout: { "icon-image": ["get", "icon"], "icon-rotate": ["get", "bearing"], "icon-rotation-alignment": "map", "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-size": ["interpolate", ["linear"], ["zoom"], 4, 0.62, 7, 0.85, 12, 1.25] }, paint: { "icon-opacity": ["case", ["==", ["get", "stale"], 1], 0.45, 1] } });
      L({ id: "rp-veh-label", type: "symbol", source: "rp-veh", minzoom: 8, layout: { "text-field": ["get", "label"], "text-size": 10.5, "text-offset": [0, 1.9], "text-font": ["Noto Sans Regular"], "text-optional": true, "text-allow-overlap": false, "text-padding": 4 }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 1.5 } });
      L({ id: "rp-veh-clusters", type: "circle", source: "rp-veh-clusters", paint: clusterCirclePaint as never });
      L({ id: "rp-veh-cluster-label", type: "symbol", source: "rp-veh-clusters", layout: { ...clusterLabelLayout, "text-font": ["Noto Sans Regular"] } as never, paint: { "text-color": "#0B1426" } });
      L({ id: "rp-zone-label", type: "symbol", source: "rp-zones", filter: ["==", ["geometry-type"], "Point"], minzoom: 8.5, layout: { "text-field": ["get", "name"], "text-size": 10.5, "text-font": ["Noto Sans Regular"], "symbol-placement": "point", "text-optional": true }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 1.4, "text-opacity": 0.85 } });
      hideLive();
      staticKey = "";
      draw(true);
    };

    const setData = (id: string, data: GeoJSON.FeatureCollection) => (m.getSource(id) as GeoJSONSource | undefined)?.setData(data);

    const draw = (force = false) => {
      if (disposed) return;
      const st = getReplay();
      if (!st.active || !st.data || !m.getSource("rp-veh")) return;
      const now = performance.now();
      if (!force && st.playing && now - lastDraw < 33) return; // about 30 frames a second while playing
      lastDraw = now;
      const f = frameAt(st.data, st.t);
      frameRef.current = f;
      // Zones and overlays change rarely: redraw only when the set in force changes.
      const key = `${st.rev}|${f.zones.map((z) => `${z.id}:${z.rev}`).join(",")}|${f.overlays.map((o) => o.id).join(",")}|${st.geofenceId}`;
      if (key !== staticKey) {
        staticKey = key;
        setData("rp-zones", fc(f.zones.filter((z) => z.ring.length >= 3).flatMap((z) => {
          const properties = { id: z.id, rev: z.rev, name: z.name, color: z.color, kind: z.kind, severity: z.severity, hours: z.hours, focus: z.id === st.geofenceId ? 1 : 0 };
          // One point per zone for its label: a polygon label repeats on every tile the polygon crosses.
          return [{ type: "Feature", geometry: { type: "Polygon", coordinates: [[...z.ring, z.ring[0]]] }, properties }, { type: "Feature", geometry: { type: "Point", coordinates: z.center }, properties }] as GeoJSON.Feature[];
        })));
        setData("rp-ov", fc(f.overlays.flatMap((o) => o.features.filter((x) => x.geometry && x.geometry.type !== "Point").map((x) => ({ ...x, properties: { ...(x.properties ?? {}), id: o.id, type: o.type, name: o.name, color: o.color, severity: o.severity } })))));
        if (!fitted && st.geofenceId) {
          const z = f.zones.find((x) => x.id === st.geofenceId) ?? st.data.zones.find((x) => x.id === st.geofenceId);
          if (z && z.ring.length) {
            fitted = true;
            const xs = z.ring.map((p) => p[0]), ys = z.ring.map((p) => p[1]);
            m.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]] as LngLatBoundsLike, { padding: { top: 90, bottom: 170, left: 60, right: 60 }, maxZoom: 13, duration: 600, bearing: m.getBearing(), pitch: m.getPitch() });
          }
        }
      }
      const trails: GeoJSON.Feature[] = [], veh: GeoJSON.Feature[] = [];
      for (const v of f.vehicles) {
        const state = v.incident ? "alert" : v.stale ? "stale" : v.status === "boarding" ? "boarding" : "on_route";
        const tr = st.data.tracks.find((x) => x.key === v.key);
        if (tr) { const line = trailAt(tr.pts, st.t, 8 * 60_000); if (line.length >= 2) trails.push({ type: "Feature", geometry: { type: "LineString", coordinates: line }, properties: { color: v.incident ? "#FF5A5F" : v.private ? "#4EA8FF" : "#3DDC97", stale: v.stale ? 1 : 0 } }); }
        veh.push({ type: "Feature", geometry: { type: "Point", coordinates: v.p }, properties: { id: v.key, icon: mapVehicleIconId({ private: v.private, kind: v.kind, state }), bearing: v.heading, stale: v.stale ? 1 : 0, label: mapVehicleLabel(v), status: v.status, state } });
      }
      const laid = layoutVehicles(projectorFromMap(m), veh.map((f) => {
        const c = (f.geometry as GeoJSON.Point).coordinates;
        const pr = f.properties as { id: string; status?: string; state?: string };
        return { id: pr.id, lon: c[0]!, lat: c[1]!, status: pr.status, state: pr.state, atPark: pr.status === "boarding" || pr.status === "arrived" };
      }), []);
      const byId = new Map(laid.vehicles.map((x) => [x.id, x]));
      const placed = veh.flatMap((f) => {
        const pr = f.properties as { id: string };
        const pl = byId.get(pr.id); if (!pl) return [];
        return [{ ...f, geometry: { type: "Point" as const, coordinates: [pl.lon, pl.lat] } }];
      });
      setData("rp-trail", fc(trails));
      setData("rp-veh", fc(placed));
      setData("rp-veh-clusters", fc(clusterFeatures(laid.clusters)));
      setData("rp-veh-leaders", fc(leaderFeatures(laid.leaders)));
      setData("rp-ze", fc(f.zoneEvents.map((e) => {
        const color = e.outcome === "alarm" ? "#E5484D" : e.outcome === "notified" || e.outcome === "warned" ? "#F59E3B" : e.event === "exit" ? "#8B95A7" : "#4EA8FF";
        return { type: "Feature", geometry: { type: "Point", coordinates: [e.lon, e.lat] }, properties: { id: e.id, color, pulse: e.ageMs < PULSE_MS ? 1 - e.ageMs / PULSE_MS : 0, fade: Math.max(0.25, 1 - e.ageMs / EVENT_VISIBLE_MS) } };
      })));
      setData("rp-inc", fc(f.incidents.map((i) => ({ type: "Feature", geometry: { type: "Point", coordinates: [i.lon, i.lat] }, properties: { id: i.id, icon: entityImageId(i.severity === "high" ? "incident" : "alert"), phase: i.phase, fresh: i.fresh ? 1 : 0, pulse: ((st.t - i.at) % 20_000) / 20_000 } }))));
    };

    // The map may be handed over before or after its style has loaded (the Control room passes it from its own style.load
    // handler), and isStyleLoaded() is also false while tiles load. So `add` is safe to call repeatedly (it only adds what is
    // missing) and is retried on every style event and when the map goes idle, until the replay sources exist.
    const ready = () => REPLAY_LAYERS.every((id) => !!m.getLayer(id));
    const tryAdd = () => {
      if (disposed) return;
      if (!ready()) { try { add(); } catch { /* style not ready yet: the next style / idle event retries */ } }
      if (getReplay().active) hideLive();
    };
    const onStyle = () => tryAdd();
    const onStyleData = () => tryAdd();
    tryAdd();
    m.once("load", tryAdd);
    m.on("style.load", onStyle);
    m.on("styledata", onStyleData);
    m.on("idle", tryAdd);
    const unsub = subscribeReplay(() => draw(false));
    let layoutRaf = 0;
    const relayout = () => { if (layoutRaf) return; layoutRaf = requestAnimationFrame(() => { layoutRaf = 0; if (getReplay().active) draw(true); }); };
    const onCluster = (e: { features?: GeoJSON.Feature[] }) => {
      const f0 = e.features?.[0]; const pr = (f0?.properties ?? {}) as Record<string, unknown>;
      const cam = clusterFromProps(pr);
      if (!cam || !f0 || f0.geometry.type !== "Point") return;
      const [lon, lat] = f0.geometry.coordinates as [number, number];
      const view = clusterCamera({ ...cam, lon, lat }, m.getZoom());
      if ("bounds" in view) m.fitBounds(view.bounds, { padding: 80, maxZoom: 16, duration: 500, bearing: m.getBearing(), pitch: m.getPitch() });
      else m.easeTo({ center: view.center, zoom: view.zoom, duration: 500, bearing: m.getBearing(), pitch: m.getPitch() });
    };
    m.on("move", relayout); m.on("zoom", relayout); m.on("rotate", relayout);
    m.on("click", "rp-veh-clusters", onCluster as never);

    const unhover = registerHoverSource(m, "replay", HOVER_LAYERS, (feat, layer) => {
      const f = frameRef.current;
      const pr = (feat.properties ?? {}) as Record<string, unknown>;
      const id = String(pr.id ?? "");
      if (!f) return null;
      if (layer === "rp-veh-clusters" || layer === "rp-veh-cluster-label") {
        const n = Number(pr.count);
        const worst = String(pr.worst ?? "ok");
        return hoverGeneric(id || "cluster", "Vehicles", `${Number.isFinite(n) ? n : "Several"} in this area`, [worst !== "ok" ? `Includes a ${worst} vehicle` : "Click to zoom in"]);
      }
      if (layer === "rp-veh") {
        const v = f.vehicles.find((x) => x.key === id);
        if (!v) return null;
        return hoverVehicle({ id: v.key, plate: v.plate, code: v.code, operator: v.operator, origin: v.origin, destination: v.destination, status: v.incident ? "alert" : v.stale ? "stale" : undefined, state: STATE_LABEL[v.status] ?? v.status, speedKph: v.speed, private: v.private, kind: v.kind, lastFixAt: null, ageSec: null });
      }
      if (layer === "rp-inc") {
        const i = f.incidents.find((x) => x.id === id);
        if (!i) return null;
        const m2 = hoverIncident({ id: i.id, title: i.label, severity: i.severity, at: new Date(i.at).toISOString(), plate: i.plate, operator: i.operator });
        return { ...m2, rows: [...m2.rows, `At replay time: ${i.phase}`] };
      }
      if (layer === "rp-ze") {
        const e = f.zoneEvents.find((x) => x.id === id);
        if (!e) return null;
        return hoverGeneric(`ze:${e.id}`, "Zone event", `${EVENT_LABEL[e.event] ?? e.event} · ${e.zone}`, [`${fmtClock(e.at)} WAT`, e.plate, OUTCOME_LABEL[e.outcome] ?? e.outcome]);
      }
      if (layer === "rp-zone-fill") return hoverGeofence({ id: String(pr.id), title: String(pr.name ?? "Zone"), kind: String(pr.kind ?? ""), severity: String(pr.severity ?? ""), area: `Revision ${pr.rev} · ${pr.hours ?? ""}` });
      if (layer.startsWith("rp-ov")) return pr.type === "risk_zone" ? hoverGeneric(`rz:${id}`, "Risk zone", String(pr.name ?? "Risk zone"), [`${pr.severity} risk`]) : pr.type === "hotspot" ? hoverGeneric(`hs:${id}`, "Hotspot suggestion", String(pr.name ?? "Hotspot")) : hoverAdvisory({ id, title: String(pr.name ?? "Advisory"), severity: String(pr.severity ?? "") });
      return null;
    });

    return () => {
      disposed = true;
      unsub(); unhover();
      cancelAnimationFrame(layoutRaf);
      m.off("load", tryAdd);
      m.off("style.load", onStyle); m.off("styledata", onStyleData); m.off("idle", tryAdd); m.off("move", relayout); m.off("zoom", relayout); m.off("rotate", relayout); m.off("click", "rp-veh-clusters", onCluster as never);
      try {
        for (const id of [...REPLAY_LAYERS].reverse()) if (m.getLayer(id)) m.removeLayer(id);
        for (const id of SRC) if (m.getSource(id)) m.removeSource(id);
        showLive();
      } catch { /* map already removed */ }
    };
  }, [map, dark]);
  return null;
}
