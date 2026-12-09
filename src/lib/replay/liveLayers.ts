/**
 * Which live map layers are switched off while the map replay (time travel) is on.
 * Parks and landmarks are static places and stay; vehicles, routes, incidents, advisories, risk zones, geofences and
 * selection highlights are live and go, so the replay only shows what was there at the replay time.
 */

/** Control room map (MapView): one line per live trip, vehicle symbols, clusters, leaders, incident / nearby points, advisories, corridors. */
export const isControlLiveLayer = (id: string): boolean =>
  /^sc-(vehicles?|veh-hover|route-|points|pt-|point-labels|shape-|corridor-|lines|draft-|gf-|adv-)/.test(id);

/** Home live map (LiveHome): vehicles, ambulances, geofences, advisories, the selected trip's trail, and the live route lines. */
export const isHomeLiveLayer = (id: string): boolean => /^sc-(veh|amb|gf|adv|sel|routes)/.test(id);
