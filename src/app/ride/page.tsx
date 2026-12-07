import { redirect } from "next/navigation";
import { getActiveViewer } from "@/lib/guard";
import { AdminPage } from "@/components/admin/ui";
import { mapClientConfig } from "@/lib/map/config";
import { parseLngLat } from "@/lib/apiHelpers";
import { GetRide } from "./GetRide";

export const dynamic = "force-dynamic";
export const metadata = { title: "Get a ride" };

/** Get a ride. Quick picks come from the link that opened it: ?to=lon,lat&toLabel=… (family link, arrival screen). */
export default async function GetRidePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const qs = new URLSearchParams(Object.entries(sp).filter(([, v]) => v != null) as [string, string][]).toString();
  const v = await getActiveViewer();
  if (!v) redirect(`/login?next=${encodeURIComponent(`/ride${qs ? `?${qs}` : ""}`)}`);
  const to = parseLngLat(sp.to);
  const quick = to ? [{ label: (sp.toLabel ?? "Destination").slice(0, 60), at: to, kind: (sp.kind === "park" ? "park" : sp.kind === "traveller" ? "traveller" : "place") as "park" | "traveller" | "place" }] : [];
  const from = parseLngLat(sp.from);
  return (
    <AdminPage v={v} active="/ride" title="Get a ride" icon="CarFront" back={{ fallback: "/" }}>
      <div className="mx-auto max-w-2xl"><GetRide config={mapClientConfig({ staff: false })} quick={quick} from={from ? { at: from, label: (sp.fromLabel ?? "Pickup").slice(0, 60) } : null} /></div>
    </AdminPage>
  );
}
