import { InfoTip } from "@/components/ui/Tooltip";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getActiveViewer } from "@/lib/guard";
import { canUseApp } from "@/lib/apps";
import { WrongRole } from "@/components/app/WrongRole";
import { gateApp } from "@/lib/appGate";
import { driverContext } from "@/lib/driver";
import { mapClientConfig } from "@/lib/map/config";
import { inboxFor, pendingAlerts } from "@/lib/messages";
import { lostForDriver } from "@/lib/lostItems";
import { LostInbox } from "@/app/rides/LostInbox";
import { RideRinger } from "@/components/rides/RideRinger";
import { rideDriverState } from "@/lib/rides";
import { AppShell, appMetadata, Card, ProfileCard, SettingsList, SettingsRow, SignOutButton, ThemeToggle } from "@/components/app/AppShell";
import { AppChrome } from "@/components/app/AppChrome";
import DriverApp from "@/app/driver/DriverApp";
import { DriverInbox } from "./DriverInbox";
import { appSignOut } from "../actions";
import { aiFlags } from "@/lib/ai/config";
import { ReportProblem } from "@/components/ai/ReportProblem";
import type { LngLat } from "@/lib/geo";
import { JoinCodes, TripNoteForm } from "@/app/park/trips/[id]/DeskTools";
import { SealedPdfLink } from "@/components/manifest/SealedPdfLink";

export const dynamic = "force-dynamic";
export const metadata = appMetadata("driver");

export default async function DriverAppPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const gate = await gateApp("driver");
  if (gate.kind === "login") redirect("/app?next=/app/driver");
  if (gate.kind === "wrong") return <WrongRole v={gate.v} attempted="driver" />;
  const v = gate.v;
  const tab = (await searchParams).tab ?? "trip";
  const alerts = await pendingAlerts(v.user.id);
  if (tab === "messages") {
    const [rows, lost] = await Promise.all([inboxFor(v.user.id, 40), lostForDriver(v.user.id, 10)]);
    const openLost = lost.filter((l) => !["closed", "returned", "reported"].includes(l.status));
    return (
      <AppChrome slug="driver" tab="messages" title="Messages" badge={{ messages: alerts.length }}>
        {openLost.length > 0 && <LostInbox rows={openLost} />}
        <DriverInbox initial={rows.map(({ m, fromName }) => ({ id: m.id, body: m.body, at: m.createdAt.toISOString(), from: m.scope === "proximity" || m.scope === "zone" ? "Safe Corridor alert" : fromName ?? "Control room", mine: m.fromUserId === v.user.id, ackRequired: m.ackRequired, ackedAt: m.ackedAt?.toISOString() ?? null }))} />
      </AppChrome>
    );
  }
  if (tab === "me") {
    const [d] = await db.select().from(schema.drivers).where(eq(schema.drivers.userId, v.user.id));
    return (
      <AppChrome slug="driver" tab="me" title="Me" badge={{ messages: alerts.length }}>
        <ProfileCard slug="driver" name={v.user.displayName} detail={v.memberships.filter((m) => m.role === "driver").map((m) => m.tenantName).join(", ")} />
        <SettingsList>
          <SettingsRow icon="BadgeCheck" title={`Licence ${d?.licenseNo ?? "—"}`} detail={d?.licenseExpires ? `Expires ${d.licenseExpires}` : "No expiry date on file"} />
          <SettingsRow icon="Fingerprint" title="NIN" detail={d?.ninEnc ? "On file" : "Not given (optional)"} />
          <SettingsRow icon="KeyRound" title={<span className="inline-flex items-center gap-1.5">Cancel and duress PINs<InfoTip text="In danger, enter the duress PIN on the cancel screen. It looks like a cancel but silently alerts the control room." doc="apps#driver" /></span>} detail="Set by your operator" />
          <SettingsRow icon="Route" title="My rides" detail="Ride memory and left items" href="/rides" />
          <ThemeToggle variant="row" />
        </SettingsList>
        <form action={appSignOut.bind(null, "driver")}><SignOutButton /></form>
      </AppChrome>
    );
  }
  const ctx = await driverContext();
  const ai = await aiFlags("triage", "voice");
  const rideState = await rideDriverState(v.user.id).catch(() => null);
  let trip = null;
  let closed = false;
  if (ctx?.trip) {
    const [r] = await db.select({ r: schema.routes, plate: schema.vehicles.plate }).from(schema.routes).innerJoin(schema.vehicles, eq(schema.vehicles.id, ctx.trip.vehicleId)).where(eq(schema.routes.id, ctx.trip.routeId));
    closed = !!ctx.trip.manifestClosedAt;
    trip = { id: ctx.trip.id, code: ctx.trip.code, status: ctx.trip.status, origin: r.r.origin, destination: r.r.destination, plate: r.plate, path: r.r.path as LngLat[] };
  }
  return (
    <AppChrome slug="driver" tab="trip" title={trip ? `${trip.origin} → ${trip.destination}` : "No active trip"} badge={{ messages: alerts.length }}>
      <RideRinger initialOn={!!rideState?.available} />
      <DriverApp trip={trip} config={mapClientConfig({ staff: false })} />
      {trip && (
        <>
          <Card icon="QrCode" title="Walk-on PIN and QR" hint="Passengers scan or enter this PIN">
            <JoinCodes tripId={trip.id} />
          </Card>
          <Card icon="MessageSquare" title="Trip update" hint="Family see this on the safety link">
            <TripNoteForm tripId={trip.id} />
          </Card>
          <Card icon="ClipboardList" title="Passenger manifest" hint="Details stay hidden until you show them">
            <div className="flex flex-wrap gap-2">
              <a className="btn btn-soft" href={`/trips/${trip.id}/manifest`}>Open manifest</a>
              <SealedPdfLink tripId={trip.id} closed={closed} />
            </div>
          </Card>
        </>
      )}
      {ai.triage && <Card icon="Flag" title="Report a problem" hint="Not an emergency"><ReportProblem voice={ai.voice} /></Card>}
    </AppChrome>
  );
}
