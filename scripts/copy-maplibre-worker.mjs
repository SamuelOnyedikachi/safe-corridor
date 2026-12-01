// MapLibre 6 runs its tile worker from a separate module file. Bundlers cannot resolve it, so we serve it from /public.
import fs from "fs";
fs.mkdirSync("public/maplibre", { recursive: true });
fs.copyFileSync("node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs", "public/maplibre/maplibre-gl-worker.mjs");
console.log("[maplibre] worker copied to public/maplibre");
