import { requireViewer } from "@/lib/guard";
import { isCentral, isStaff } from "@/lib/permissions";
import { liveSnapshot } from "@/lib/live";
import { mapClientConfig } from "@/lib/map/config";
import { StaffHeader } from "@/components/StaffHeader";
import ControlRoom from "./ControlRoom";

export const dynamic = "force-dynamic";
export const metadata = { title: "Control room" };

export default async function ControlPage() {
  const v = await requireViewer((x) => x.isSuperAdmin || (isStaff(x) && x.memberships.length > 0 && !x.memberships.every((m) => m.role === "park_clerk" || m.role === "corridor_admin")), "/control");
  const snap = await liveSnapshot(v);
  const room = v.isSuperAdmin ? "Super admin · all operators" : isCentral(v) ? "Central 24/7 room" : v.memberships.some((m) => m.role === "agency_officer") ? `${v.memberships.find((m) => m.role === "agency_officer")!.tenantName} · handed-over incidents` : `${v.memberships[0]?.tenantName} control room`;
  return (
    <div className="flex h-screen flex-col bg-night">
      <StaffHeader v={v} active="/control" />
      <ControlRoom config={mapClientConfig({ staff: true })} initial={JSON.parse(JSON.stringify(snap))} roomLabel={room} />
    </div>
  );
}
