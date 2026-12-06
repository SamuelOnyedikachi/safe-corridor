"use client";
import type { ReactNode } from "react";
import type { Map as MlMap } from "maplibre-gl";
import { Footer, MapControls } from "@/components/live/Panels";

/** Country bounds used by the live map and control room "home" control. */
export const NIGERIA_BOUNDS: [[number, number], [number, number]] = [[2.6, 4.2], [14.7, 13.9]];

/**
 * Shared map chrome: the right-side zoom / locate / home / fullscreen stack, the bottom dock (passed in),
 * and the full-width attribution footer. The parent should also have the `sc-live` class so the MapLibre
 * attribution bar uses the same background and sits just above this footer.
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
  return (
    <>
      <MapControls
        shifted={shifted}
        onZoom={(d) => map?.zoomTo((map.getZoom() ?? 6) + d, { duration: 250 })}
        onHome={() => map?.fitBounds(NIGERIA_BOUNDS, { padding: 30, duration: 800 })}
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
      {dock}
      <Footer offline={offline} />
    </>
  );
}
