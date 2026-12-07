"use client";
import { useEffect, useState, type ReactNode } from "react";
import type { Map as MlMap } from "maplibre-gl";
import { Compass, Footer, MapControls } from "@/components/live/Panels";

/** Country bounds used by the live map and control room "home" control. */
export const NIGERIA_BOUNDS: [[number, number], [number, number]] = [[2.6, 4.2], [14.7, 13.9]];

/** Current bearing and pitch of a map, updated as it rotates or tilts. */
export function useMapBearing(map: MlMap | null) {
  const [cam, setCam] = useState({ bearing: 0, pitch: 0 });
  useEffect(() => {
    if (!map) return;
    const read = () => setCam((c) => { const b = map.getBearing(), p = map.getPitch(); return Math.abs(c.bearing - b) < 0.1 && Math.abs(c.pitch - p) < 0.1 ? c : { bearing: b, pitch: p }; });
    read();
    map.on("rotate", read); map.on("pitch", read); map.on("moveend", read);
    return () => { map.off("rotate", read); map.off("pitch", read); map.off("moveend", read); };
  }, [map]);
  return cam;
}

/**
 * Shared map chrome: the right-side compass / zoom / locate / home / fullscreen stack, the bottom dock (passed in),
 * and the full-width attribution footer. The parent should also have the `sc-live` class so the MapLibre
 * attribution bar uses the same background and sits just above this footer.
 * On phones (where the stack is hidden) a small compass appears while the map is rotated or tilted.
 */
export function MapChrome({
  map, dock, shifted = false, offline = false, onLocate, onLocateError,
}: {
  map: MlMap | null;
  dock: ReactNode;
  shifted?: boolean;
  offline?: boolean;
  onLocate?: (at: [number, number]) => void;
  onLocateError?: () => void;
}) {
  const { bearing, pitch } = useMapBearing(map);
  const north = () => map?.easeTo({ bearing: 0, pitch: 0, duration: 400 });
  const rotate = (deg: number) => { if (map) map.setBearing(map.getBearing() + deg); };
  const turned = Math.abs(bearing) > 0.5 || pitch > 0.5;
  return (
    <>
      <MapControls
        shifted={shifted}
        bearing={bearing}
        pitch={pitch}
        onNorth={north}
        onRotate={rotate}
        onZoom={(d) => map?.zoomTo((map.getZoom() ?? 6) + d, { duration: 250 })}
        onHome={() => map?.fitBounds(NIGERIA_BOUNDS, { padding: 30, duration: 800, bearing: 0, pitch: 0 })}
        onLocate={() => navigator.geolocation?.getCurrentPosition(
          (g) => {
            const at: [number, number] = [g.coords.longitude, g.coords.latitude];
            onLocate?.(at);
            map?.flyTo({ center: at, zoom: 10, duration: 800 });
          },
          () => onLocateError?.(),
        )}
        onFullscreen={() => { const el = document.documentElement; (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen()).catch(() => {}); }}
      />
      {turned && <Compass bearing={bearing} pitch={pitch} onNorth={north} className="absolute right-3 top-[132px] z-20 md:hidden" />}
      {dock}
      <Footer offline={offline} />
    </>
  );
}
