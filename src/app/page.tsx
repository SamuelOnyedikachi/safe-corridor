import { getViewer } from "@/lib/auth";
import { isStaff } from "@/lib/permissions";
import { mapFeed, type Feed } from "@/lib/liveMap";
import { mapClientConfig } from "@/lib/map/config";
import { publicDelayMinutes } from "@/lib/publicStatus";
import LiveHome from "@/components/live/LiveHome";

export const dynamic = "force-dynamic";

const empty = (superAdmin: boolean, staff: boolean): Feed => ({
  at: new Date().toISOString(), viewer: { mode: "delayed", delayMin: publicDelayMinutes(), staff, superAdmin, name: null },
  vehicles: [], routes: {}, parks: [], advisories: [], busiest: [], stats: { onRoad: 0, tripsToday: 0, arrivedToday: 0, operators: 0, boarding: 0 }, demo: false,
});

/** Public home: a full-screen map of vehicles on Nigerian roads. What each viewer sees (live or delayed) is decided in mapFeed on the server. */
export default async function Home() {
  const v = await getViewer();
  const staff = isStaff(v);
  const initial = await mapFeed(v).catch((e) => { console.error("[home] feed", e); return empty(!!v?.isSuperAdmin, staff); });
  // Google stays a staff-only view in the control room, so the public home never gets a Google key.
  return <LiveHome config={mapClientConfig({ staff: false })} initial={JSON.parse(JSON.stringify(initial))} signedIn={staff} />;
}
