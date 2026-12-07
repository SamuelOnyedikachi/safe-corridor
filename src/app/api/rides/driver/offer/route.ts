import { apiViewer, json } from "@/lib/apiHelpers";
import { currentOffer, driverRide, rideDriverState } from "@/lib/rides";

export const dynamic = "force-dynamic";

/** Polled every few seconds by the driver app while available: the ringing offer, or the ride in progress. */
export async function GET(req: Request) {
  const a = await apiViewer(req); if ("res" in a) return a.res;
  const [offer, ride, st] = await Promise.all([currentOffer(a.v.user.id), driverRide(a.v.user.id), rideDriverState(a.v.user.id)]);
  return json({ available: !!st?.available, offer, ride });
}
