import { InfoTip } from "@/components/ui/Tooltip";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getActiveViewer } from "@/lib/guard";
import { canUseApp } from "@/lib/apps";
import { driverContext } from "@/lib/driver";
import { mapClientConfig } from "@/lib/map/config";
import { inboxFor, pendingAlerts } from "@/lib/messages";
import { AppShell, appMetadata, Card } from "@/components/app/AppShell";
import DriverApp from "@/app/driver/DriverApp";
import { DriverInbox } from "./DriverInbox";
import { appSignOut } from "../actions";
import { aiFlags } from "@/lib/ai/config";
import { ReportProblem } from "@/components/ai/ReportProblem";
import type { LngLat } from "@/lib/geo";

export const dynamic = "force-dynamic";
export const metadata = appMetadata("driver");

export default async function DriverAppPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const v = await getActiveViewer();
  if (!v || !canUseApp(v, "driver")) redirect("/app/driver/login");
  const tab = (await searchParams).tab ?? "trip";
  const alerts = await pendingAlerts(v.user.id);
  if (tab === "messages") {
    const rows = await inboxFor(v.user.id, 40);
    return (
      <AppShell slug="driver" tab="messages" title="Messages" badge={{ messages: alerts.length }}>
        <DriverInbox initial={rows.map(({ m, fromName }) => ({ id: m.id, body: m.body, at: m.createdAt.toISOString(), from: m.scope === "proximity" || m.scope === "zone" ? "Safe Corridor alert" : fromName ?? "Control room", mine: m.fromUserId === v.user.id, ackRequired: m.ackRequired, ackedAt: m.ackedAt?.toISOString() ?? null }))} />
      </AppShell>
    );
  }
  if (tab === "me") {
    const [d] = await db.select().from(schema.drivers).where(eq(schema.drivers.userId, v.user.id));
    return (
      <AppShell slug="driver" tab="me" title="Me" badge={{ messages: alerts.length }}>
        <Card><p className="text-lg font-semibold">{v.user.displayName}</p><p className="text-sm text-snow/55">{v.memberships.filter((m) => m.role === "driver").map((m) => m.tenantName).join(", ")}</p>
          <p className="mt-2 text-sm text-snow/60">Licence {d?.licenseNo ?? "—"}{d?.licenseExpires ? ` · expires ${d.licenseExpires}` : ""} · NIN {d?.ninEnc ? "on file" : "not given (optional)"}</p></Card>
        <Card><p className="flex items-center gap-1.5 text-sm text-snow/70">Cancel and duress PINs<InfoTip text="In danger, enter the duress PIN on the cancel screen. It looks like a cancel but silently alerts the control room." doc="apps#driver" /></p></Card>
        <form action={appSignOut.bind(null, "driver")}><button className="btn btn-ghost w-full">Sign out</button></form>
      </AppShell>
    );
  }
  const ctx = await driverContext();
  const ai = await aiFlags("triage", "voice");
  let trip = null;
  if (ctx?.trip) {
    const [r] = await db.select({ r: schema.routes, plate: schema.vehicles.plate }).from(schema.routes).innerJoin(schema.vehicles, eq(schema.vehicles.id, ctx.trip.vehicleId)).where(eq(schema.routes.id, ctx.trip.routeId));
    trip = { id: ctx.trip.id, code: ctx.trip.code, status: ctx.trip.status, origin: r.r.origin, destination: r.r.destination, plate: r.plate, path: r.r.path as LngLat[] };
  }
  return (
    <AppShell slug="driver" tab="trip" title={trip ? `${trip.origin} → ${trip.destination}` : "No active trip"} badge={{ messages: alerts.length }}>
      <div className="-mx-4 -mt-4 bg-night text-snow"><DriverApp trip={trip} config={mapClientConfig({ staff: false })} /></div>
      {ai.triage && <Card><p className="mb-2 text-sm font-semibold">Report a problem (not an emergency)</p><ReportProblem voice={ai.voice} /></Card>}
    </AppShell>
  );
}
