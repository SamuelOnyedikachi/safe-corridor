---
title: Live map
area: Maps
order: 20
access: public
summary: Reading the public live map, its delay, widgets and tools.
---

## Reading the map {#reading}
Vehicles are shown as small top-down icons coloured by status (or arrows in the simpler marker style). A private traveller's car is always a blue car icon labelled “Private trip” (the plate and code stay off the map; the hover card follows the same masking as the rest of the page). Ambulances use a rose ambulance icon with a roof cross. Motor parks use a small building icon, not a bare dot. Point advisories, incidents and alerts use the same family of coloured pins as landmarks. Your own location stays a simple blue dot. Tap a vehicle to see its route, progress and last update. Search finds a vehicle, trip code, operator, route or town.

## Public delay {#public-delay}
The public map is deliberately delayed and shows town-level positions only, so it cannot be used to follow a vehicle in real time. Signed-in staff with live access see current positions, scoped to what their role may see. Family can follow a trip from the QR code on the ticket (town level, 30 minute delay).

## Map style {#map-style}
**Map** in the dock switches Night, Day and OSM. The style also sets the site theme. Press **S** on any page (including this one) to switch between Day and Night; it is ignored while you are typing. If the company map cannot load, the public OpenStreetMap tiles are used and a note says so.

## Widgets {#widgets}
**Widgets** in the dock turns the Network now, Busiest corridors and Advisories panels on or off. Tap a Network now number to list the vehicles behind it (Operators lists operators, then each one's vehicles); the back arrow steps out, and tapping a vehicle selects it on the map. The vertical drawing toolbar moves to start where the open widgets end, and returns to the page edge when they are off.

## Filters {#filters}
**Filters** limits the map by operator, vehicle kind and status, and shows or hides advisories. Staff can also show or hide geofence zones.

## Drawing tools {#draw-tools}
The vertical toolbar (select, line, circle, polygon, freehand, text, markers, measure, and for staff query area and nearest landmark) is only for roles the super admin chooses; it is off for everyone by default and never shown to signed-out visitors. Circles are set by dragging from the centre to the edge. Drawings are for your own view and export.

Tool prompts, in short: **Select** lets you click a shape and drag its handles (white handles move a point, small handles add one; Delete removes). **Line** and **Polygon**: click points, then Enter or double-click to finish; Esc cancels and Backspace removes the last point. **Circle**: drag from the centre to the radius, then edit with the centre and edge handles. **Freehand**: hold and draw. **Text** and **Marker**: choose the label or marker, then click the map. **Measure** and **Measure area**: see [Measurements](#measurements). Area boundaries (state, LGA) come from OCHA COD-AB (CC BY-IGO), simplified.

## Measurements {#measurements}
**Measure** (distance) and **Measure area**: click points, then double-click or Enter to keep the measurement. Kept measurements stay on the map, so you can have several at once; the panel lists them with **Query**, remove (×) and **Clear all**. Esc cancels only the one you are drawing. Distance lines are a thin dashed stroke, dark on the Day map and white on the Night map, and recolour when you switch styles. Distance labels are dark with a light halo by day, and white with a dark halo at night. Measure area keeps the colour you pick from the palette; that colour is not changed by the map style, though a contrasting outline and label halo keep it readable. Measurements are saved in your browser.

## Hover {#hover}
On a pointer, hover any item on the map (a vehicle, landmark, incident, park, advisory, route, corridor, measurement, drawing, query result, and so on) to see a short card: name, kind, and the useful facts — never a phone or NIN. Private trips follow the same masking as the rest of the map. The card stays off on touch; a tap still selects as before.

## Nearest landmark {#nearest-landmark}
Staff only. Select a vehicle, or pick the tool and click a map item or any point, to list the closest approved landmarks with straight-line distances. Filter by kind (police, FRSC, hospitals, health centres, fuel, motor parks, government, schools, churches, mosques) or search by name; click a result to fly to it. Each landmark on the map is a small coloured pin with a kind glyph (a shield for police, a cross for hospitals, and so on) and its name underneath. When pins are crowded the labels hide; the one you selected stays labelled.

## Query area {#query-area}
Staff only. Pick a drawn circle, polygon, line or kept measurement (lines are widened by the buffer you choose), or draw one from the panel. The panel lists each section with its count and a short detail line; tap a row (or switch to cards) to see the items, and back with the arrow. Sections include vehicles, trips, drivers, passengers, incidents, alerts, advisories, parks, departures, private trips, ambulances, zone events from the last 24 hours and landmarks. Landmarks shown on the map (including Show on map, Show all on map, and nearest help) use the same kind pins and name labels. A result that is already on the map (a vehicle, park, incident or advisory) is not drawn again; the existing icon gets a thin, quiet ring when you select or hover it. You only see what your role and organisation may see: private trips are central and super admin only, passenger lists need manifest access, phone and NIN are masked, and opening the passenger list is recorded in the audit log.

**Map zones as areas.** With Query area on, click a geofence, advisory, risk zone, park or route on the map, or search under **Or query a map zone** (geofences, advisories, risk zones, hotspot suggestions, route corridors, parks, states, senatorial districts, LGAs and towns). The zone's real shape is used: a circular geofence or a park radius stays a circle, a route corridor uses the route's own buffer, an advisory covers its areas, its roads (300 m either side) and its points (500 m around). The header names the zone, for example "Geofence: Okene–Lokoja night restriction". You can pick only zones you may see: another operator's geofences and routes are not offered, and hotspot suggestions are for reviewers.

**Ask AI** answers questions about the area from the same scoped data; **Open in AI chat** continues in the assistant with the area pinned to the chat. The assistant never runs its own database queries.


## Replay {#replay}
Staff only, signed in. Press **Replay** in the map dock to go back in time: the map shows where vehicles were, which incidents were open and which zone events happened at the moment on the timeline. A thin amber frame and the pulsing **Replay** chip show you are not looking at live data; **Back to live** (or Esc) returns to now. The live widgets hide while you replay.

The media bar at the bottom works like a player:
- **Play / Pause** (Space or K). At the end of the window the button restarts it.
- **Rewind** and **Fast-forward** (J and L, or the arrow keys) jump back or ahead; the jump grows with the speed. Shift + arrow steps to the previous or next event.
- **Speed**: 1x to 600x. At 60x an hour plays in a minute.
- **Timeline**: drag or click to seek. Red and amber ticks mark incidents and zone events; the lighter band shows history already loaded.
- **Date and time (WAT)**: pick any moment within the retention period, use a quick pick (1 h or 3 h ago, 06:00, 10:00 or 18:00 today, yesterday at the same time) or change the timeline window (1 to 24 hours).

Vehicles move along short trails between their recorded positions. A vehicle with no position for a few minutes is drawn faded; after a long gap it is hidden rather than guessed. Incidents appear when they were raised and disappear when they were closed; zone events show as rings for 15 minutes after they happened. Geofences are drawn as they were at that time (see [Geofences](/docs/geofences#replay)).

Replay never shows more than your live view would: operators see their own trips, private trips are central and super admin only, government trips need a grant, and the public map has no replay. Private plates in zone events are masked unless you see everything. Replay goes back as far as positions are kept (the retention period in Platform settings).

**Querying the past.** Pause and use **Query area**: the panel says "As at 10:00 WAT (replay)" and lists the vehicles that were inside then, incidents open then, zone events in the hour before and advisories in force. Passenger lists are not part of replay. Hover cards and **Ask AI** also use the replay moment. The address bar keeps the moment (`?replay=`), so you can share the link with a colleague who has the same access.
## Compact toolbar {#compact-toolbar}
On short screens the toolbar groups related tools (Draw, Annotate, Measure, Analyse) into one button each. The button shows the last tool you used; click it (or press Enter) to open the group to the side, and Esc to close. Tool shortcuts keep working. The toolbar never runs past the map's free height.


## Keyboard shortcuts {#shortcuts}
These keys work when you are not typing in a field, and letter keys are ignored when Ctrl, Cmd or Alt is held.

**Everywhere**
- **S** — switch between Day and Night. This is the same setting as **Map** in the dock and **My account → Appearance**, so the map basemap follows and the choice is saved. OSM is a light theme, so **S** takes you to Night.

**Map search** (live map and control room)
- **/** or **Ctrl+K** (**Cmd+K** on a Mac) — focus search.

**Map tools** (when the drawing toolbar is shown)
- **V** Select and edit, **L** Line, **C** Circle, **P** Polygon, **F** Freehand, **T** Text label, **M** Fence, barricade or pin, **D** Measure distance, **A** Measure area, **Q** Query area, **N** Nearest landmark.
- **Esc** cancel, **Enter** finish, **Backspace** remove the last point, **Delete** (or Backspace) remove the selected shape, **Ctrl+Z** / **Ctrl+Y** undo and redo.

**Replay** (when replay is open)
- **Space** or **K** play or pause, **J** / **L** or the arrow keys jump, **[** / **]** previous or next event, **Esc** back to live.

## Advisories and risk zones {#advisories}
Live advisories (road closures, floods, security) and standing risk zones are drawn on the map. Public advisories show a rough location only. See [Map data](/docs/map-data).

## FRSC critical corridors {#frsc-corridors}
The 11 FRSC critical corridors (always covered) are drawn as soft blue bands along the real roads, each labelled with its number and towns, for example "6. Abuja – Kaduna – Kano · Always covered". Switch them with **FRSC corridors** under Filters → Layers. Trips and alarms on a corridor carry a small **FRSC n** badge, and alarms there go to FRSC straight away.
