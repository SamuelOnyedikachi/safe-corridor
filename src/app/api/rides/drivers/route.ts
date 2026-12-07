import { apiViewer, json, parseLngLat } from "@/lib/apiHelpers";
import { nearbyDrivers } from "@/lib/rides";
import { allowShared } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

/** Available, verified drivers near the pickup, by route ETA, with a fare estimate for the trip. */
export async function GET(req: Request) {
  const a = await apiViewer(req); if ("res" in a) return a.res;
  if (!(await allowShared(`ridedrv:${a.v.user.id}`, 30, 60_000))) return json({ error: "Slow down" }, 429);
  const u = new URL(req.url), from = parseLngLat(u.searchParams.get("from")), to = parseLngLat(u.searchParams.get("to"));
  if (!from) return json({ error: "Pickup needed." }, 400);
  const list = await nearbyDrivers(from, to, { exclude: [a.v.user.id] });
  return json({ drivers: list.map(({ at: _at, tenantId: _t, vehicleId: _v, ...d }) => d) });
}
