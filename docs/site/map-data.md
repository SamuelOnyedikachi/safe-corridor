---
title: Risk zones, advisories and landmarks
area: Maps
order: 25
access: staff
pages: /admin/corridors, /admin/landmarks, /admin/landmarks/review, /admin/schedules
summary: Standing risk zones, live advisories, landmarks and imports.
---

## Risk zones {#risk-zones}
Standing zones with stricter alarms (silence and stop timers, optional night hours). Draw a polygon with the map tools, or search a state, LGA or town under **Mark an area**. The selected polygon becomes the zone. Alarm rules use a zone from the next position report. Use live advisories for things that change by the hour.

## Live advisories {#advisories}
Draw the affected road or area; every line, shape and marker in the drawing is saved with the advisory. An advisory is live for staff at once and appears on the public map as a rough location when marked public. Advisories can expire automatically.

## Hotspot suggestions {#hotspots}
When AI hotspots are on, statistical clusters of incidents are suggested as zones. Creating a zone from a suggestion applies its alert rules immediately.

## Landmarks {#landmarks}
Police, hospitals, FRSC and fuel stations are shown as "nearest help" on every alert. Enter what you have verified; coordinates can be copied from the map toolkit. Import a CSV or GeoJSON of points from an open dataset with its source.

Imports accept CSV with `name, kind, lat, lon` (optional `state`, `phone`, `notes`) or GeoJSON points. OpenStreetMap-style `amenity` tags are understood. Always cite the source and licence. Imported rows start unverified until someone checks them. Coordinates can be copied from the map toolkit or a phone and must be inside Nigeria. Simulated landmarks (loaded with the simulation) are marked Simulated and should be replaced with real, checked entries before going live.

## OpenStreetMap import {#osm-import}
Real landmarks come from OpenStreetMap (© OpenStreetMap contributors, ODbL) along the corridors: police, FRSC, hospitals and health centres, fuel stations, motor parks and transport companies, government houses and secretariats, schools and places of worship. They are saved in `data/landmarks/osm-corridors.json`, so importing never calls Overpass. Run `npm run landmarks:import` (dry run) then `npm run landmarks:import -- --apply`, or use **Import** on the review page. Re-running is safe: rows are matched on their OSM id and your edits are kept.

## Landmark review {#review}
Health facilities and possible duplicates wait in **Admin → Landmarks → Review queue**; nothing in the queue shows on alerts until approved. Other kinds go live as unverified. AI suggestions only tidy what the source says (name, kind, phone); they never add places or numbers.

## Mark an area {#mark-area}
Search a state, senatorial district (e.g. Abia North) or LGA in the map toolkit to mark its boundary. Boundaries are from OCHA COD-AB (CC BY-IGO), simplified.
