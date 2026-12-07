import { redirect } from "next/navigation";
import { getActiveViewer } from "@/lib/guard";
import { AdminPage } from "@/components/admin/ui";
import { getSettings } from "@/lib/settings";
import { getConsent, listRides } from "@/lib/movement/server";
import { lostForDriver } from "@/lib/lostItems";
import { RideList, RidesConsent, RidesSettings } from "./RidesClient";
import { LostInbox } from "./LostInbox";

export const dynamic = "force-dynamic";
export const metadata = { title: "My rides" };

export default async function RidesPage() {
  const v = await getActiveViewer();
  if (!v) redirect("/login?next=/rides");
  const [consent, s] = await Promise.all([getConsent(v.user.id), getSettings()]);
  const days = s.movementRetentionDays;
  const isDriver = v.memberships.some((m) => m.role === "driver");
  const [rides, lost] = await Promise.all([consent.location ? listRides(v.user.id) : Promise.resolve([]), isDriver ? lostForDriver(v.user.id) : Promise.resolve([])]);
  const prefs = { location: consent.location, motion: consent.motion };
  return (
    <AdminPage v={v} active="/rides" title="My rides" icon="Route" back={{ fallback: "/" }}>
      <div className="mx-auto grid max-w-2xl gap-5">
        {lost.length > 0 && <LostInbox rows={lost} />}
        {!consent.location ? <RidesConsent initial={prefs} days={days} /> : (
          <>
            {rides.length ? <RideList rides={rides} /> : (
              <div className="card sc-fade grid place-items-center gap-2 p-10 text-center" data-testid="rides-empty">
                <p className="font-semibold">No rides yet</p>
                <p className="text-sm text-snow/55">Your rides show here after your next trip.</p>
              </div>
            )}
            <RidesSettings prefs={prefs} days={days} />
          </>
        )}
      </div>
    </AdminPage>
  );
}
