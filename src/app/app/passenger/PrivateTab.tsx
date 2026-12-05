import { Pagination } from "@/components/ui/Pagination";
import { pageSlice, type Paging } from "@/lib/paging";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm } from "@/components/admin/ActionForm";
import { StateLgaPicker } from "@/components/geo/StatePicker";
import { Card, Empty } from "@/components/app/AppShell";
import MapView from "@/components/MapView";
import { mapClientConfig } from "@/lib/map/config";
import { distanceToPath, type LngLat } from "@/lib/geo";
import { nearestTown } from "@/lib/towns";
import { activePrivateTrip, myCompanions, myPrivateTrips, myVehicles, travellerProfile } from "@/lib/privateTrips";
import { PrivateLive } from "./PrivateLive";
import { addMyCompanion, addMyVehicle, removeMyCompanion, removeMyVehicle, saveTravellerProfile, startMyTrip } from "./privateActions";

const when = (d: Date) => new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d);
const inp = "w-full rounded-lg bg-fg/5 px-3 py-2 text-sm ring-1 ring-fg/10";
const lbl = "block text-xs text-snow/60";
/** datetime-local default: 5 hours from now in Lagos time. */
const etaDefault = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 16);
const STATUS: Record<string, string> = { departed: "On the way", arrived: "Arrived", cancelled: "Cancelled", overdue: "Overdue" };

/** "My trip": a private traveller's own car, companions, the trip under way with its live track, and past trips. */
export async function PrivateTab({ phoneHash, paging }: { phoneHash: string; paging: Paging }) {
  const [prof, cars, comps, active, past] = await Promise.all([travellerProfile(phoneHash), myVehicles(phoneHash), myCompanions(phoneHash), activePrivateTrip(phoneHash), myPrivateTrips(phoneHash, 10)]);
  const history = past.filter((x) => !active || x.t.id !== active.t.id);

  if (active) {
    const route = (await db.select({ path: schema.routes.path }).from(schema.routes).where(eq(schema.routes.id, active.t.routeId)))[0];
    const path = (route?.path ?? []) as LngLat[];
    const trail = await db.select({ lat: schema.positions.lat, lon: schema.positions.lon }).from(schema.positions)
      .where(eq(schema.positions.tripId, active.t.id)).orderBy(asc(schema.positions.at)).limit(2000);
    const pos: LngLat | null = active.t.lastLon != null && active.t.lastLat != null ? [active.t.lastLon, active.t.lastLat] : null;
    const town = pos ? nearestTown(pos) : null;
    const progress = pos && path.length > 1 ? Math.round(Math.min(1, Math.max(0, distanceToPath(pos, path).progress)) * 100) : 0;
    const onBoard = await db.select({ seat: schema.passengers.seatNo }).from(schema.passengers).where(eq(schema.passengers.tripId, active.t.id));
    const due = active.p.lastCheckinAt ? Date.now() - active.p.lastCheckinAt.getTime() > active.p.checkinEveryMin * 60_000 : true;
    const late = active.p.expectedArrivalAt.getTime() < Date.now();
    return (
      <>
        <Card>
          <div className="flex items-start justify-between gap-2">
            <div><p className="text-xs text-snow/50">Trip {active.t.code} · {active.v.plate} · {active.v.model}</p><p className="font-semibold">{active.p.originLabel} → {active.p.destLabel}</p></div>
            <span className={`pill ${late ? "bg-amber/15 text-amber" : "bg-mint/15 text-mint"}`}>{late ? "Past ETA" : "On the way"}</span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-fg/10"><div className="h-full bg-mint" style={{ width: `${progress}%` }} /></div>
          <p className="mt-1 text-xs text-snow/55">{progress}% · {town ? `near ${town.name}, ${town.state}` : "waiting for first fix"} · expected {when(active.p.expectedArrivalAt)} WAT · {onBoard.length} on board</p>
        </Card>
        {path.length > 1 && (
          <div className="relative h-64 overflow-hidden rounded-2xl ring-1 ring-fg/10" data-testid="private-map">
            <MapView config={mapClientConfig({ staff: false })} showToggle={false} persistView={false} fitTo={path}
              data={{ routes: [{ id: "r", path, highlight: true }], lines: trail.length > 1 ? [{ id: "trail", path: trail.map((p) => [p.lon, p.lat] as LngLat), color: "#3DDC97", width: 4 }] : [], points: pos ? [{ id: "me", lon: pos[0], lat: pos[1], label: "You", kind: "me" }] : [] }} />
          </div>
        )}
        <Card><PrivateLive tripId={active.t.id} code={active.t.code} dueCheckin={due} shared={!!active.p.shareTokenHash} hasNok={!!prof?.nokPhone} /></Card>
        <p className="px-1 text-xs text-snow/45">Emergency 112 · FRSC 122</p>
        <History rows={history} paging={paging} />
      </>
    );
  }

  const parks = await db.select({ id: schema.parks.id, name: schema.parks.name, state: schema.parks.state }).from(schema.parks)
    .where(and(isNull(schema.parks.tenantId), eq(schema.parks.active, true))).orderBy(schema.parks.name).limit(300);
  return (
    <>
      <Card>
        <p className="mb-1 font-semibold">Travelling in your own car?</p>
        <p className="text-sm text-snow/60">Register your car and companions. <a href="/docs/private-trips" className="text-mint underline">How it works</a></p>
      </Card>

      <details className="rounded-2xl bg-fg/[0.04] p-4 ring-1 ring-fg/10" open={!prof}>
        <summary className="cursor-pointer font-semibold">1 · You {prof ? <span className="text-xs font-normal text-mint">· {prof.name}</span> : <span className="text-xs font-normal text-amber">· needed</span>}</summary>
        <ActionForm action={saveTravellerProfile} className="mt-3 grid gap-3">
          <label className={lbl}>Full name<input name="name" required defaultValue={prof?.name ?? ""} className={inp} /></label>
          <label className={lbl}>NIN (optional){prof?.ninMasked && <span className="text-snow/40"> · on file {prof.ninMasked}</span>}<input name="nin" inputMode="numeric" maxLength={11} className={inp} /></label>
          <label className={lbl}>Next of kin<input name="nokName" defaultValue={prof?.nokName ?? ""} className={inp} /></label>
          <div className="grid grid-cols-2 gap-2">
            <label className={lbl}>Their phone<input name="nokPhone" type="tel" defaultValue={prof?.nokPhone ?? ""} className={inp} /></label>
            <label className={lbl}>Relationship<input name="nokRelationship" defaultValue={prof?.nokRelationship ?? ""} className={inp} /></label>
          </div>
          <button className="btn btn-primary">Save</button>
        </ActionForm>
      </details>

      <details className="rounded-2xl bg-fg/[0.04] p-4 ring-1 ring-fg/10" open={!!prof && !cars.length}>
        <summary className="cursor-pointer font-semibold">2 · Your car <span className="text-xs font-normal text-snow/50">· {cars.length || "none yet"}</span></summary>
        {cars.map((c) => (
          <form key={c.id} action={async () => { "use server"; await removeMyVehicle(c.id); }} className="mt-2 flex items-center justify-between text-sm">
            <span><b>{c.plate}</b> · {c.model} · {c.color} · {c.seats} seats</span><button className="text-xs text-snow/45 underline">Remove</button>
          </form>
        ))}
        <ActionForm action={addMyVehicle} resetOnOk className="mt-3 grid grid-cols-2 gap-2">
          <label className={lbl}>Plate<input name="plate" required placeholder="ABC-123-XY" className={inp} /></label>
          <label className={lbl}>Seats<input name="seats" type="number" min={2} max={18} defaultValue={5} className={inp} /></label>
          <label className={lbl}>Make and model<input name="make" required placeholder="Toyota Corolla" className={inp} /></label>
          <label className={lbl}>Colour<input name="colour" required placeholder="Silver" className={inp} /></label>
          <button className="btn btn-ghost col-span-2">Add car</button>
        </ActionForm>
      </details>

      <details className="rounded-2xl bg-fg/[0.04] p-4 ring-1 ring-fg/10">
        <summary className="cursor-pointer font-semibold">3 · Companions <span className="text-xs font-normal text-snow/50">· {comps.length}</span></summary>
        {comps.map((c) => (
          <form key={c.id} action={async () => { "use server"; await removeMyCompanion(c.id); }} className="mt-2 flex items-center justify-between text-sm">
            <span>{c.name} <span className="text-snow/45">· {c.ageBand}{c.relationship ? ` · ${c.relationship}` : ""}</span></span><button className="text-xs text-snow/45 underline">Remove</button>
          </form>
        ))}
        <ActionForm action={addMyCompanion} resetOnOk className="mt-3 grid grid-cols-2 gap-2">
          <label className={`${lbl} col-span-2`}>Name<input name="name" required className={inp} /></label>
          <label className={lbl}>Age<select name="ageBand" className={inp}><option value="adult">Adult</option><option value="child">Child</option><option value="infant">Infant</option></select></label>
          <label className={lbl}>Relationship<input name="relationship" className={inp} /></label>
          <label className={lbl}>Their next of kin<input name="nokName" className={inp} /></label>
          <label className={lbl}>NOK phone<input name="nokPhone" type="tel" className={inp} /></label>
          <button className="btn btn-ghost col-span-2">Add companion</button>
        </ActionForm>
      </details>

      {prof && cars.length > 0 ? (
        <div className="rounded-2xl bg-fg/[0.04] p-4 ring-1 ring-fg/10">
          <p className="mb-3 font-semibold">4 · Start a trip</p>
          <ActionForm action={startMyTrip} className="grid gap-3">
            <label className={lbl}>Car<select name="vehicleId" className={inp}>{cars.map((c) => <option key={c.id} value={c.id}>{c.plate} · {c.model}</option>)}</select></label>
            <fieldset className="grid gap-2"><legend className="mb-1 text-xs font-semibold text-snow/70">From</legend>
              <StateLgaPicker stateName="originState" lgaName="originLga" stacked />
              <label className={lbl}>…or a motor park<select name="originPark" className={inp}><option value="">—</option>{parks.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            </fieldset>
            <fieldset className="grid gap-2"><legend className="mb-1 text-xs font-semibold text-snow/70">To</legend>
              <StateLgaPicker stateName="destState" lgaName="destLga" stacked />
              <label className={lbl}>…or a motor park<select name="destPark" className={inp}><option value="">—</option>{parks.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            </fieldset>
            <label className={lbl}>Expected arrival (WAT)<input name="eta" type="datetime-local" required defaultValue={etaDefault()} className={inp} /></label>
            {comps.length > 0 && (
              <fieldset><legend className="mb-1 text-xs text-snow/60">Who is with you</legend>
                {comps.map((c) => <label key={c.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="companion" value={c.id} /> {c.name}</label>)}
              </fieldset>
            )}
            <label className={lbl}>Check-in reminder<select name="checkinEvery" defaultValue="60" className={inp}><option value="30">Every 30 min</option><option value="60">Every hour</option><option value="120">Every 2 hours</option></select></label>
            <button className="btn btn-primary" data-testid="private-start">Start trip</button>
          </ActionForm>
        </div>
      ) : <Empty>Save your profile and add a car to start a trip.</Empty>}
      <History rows={history} paging={paging} />
    </>
  );
}

function History({ rows, paging }: { rows: Awaited<ReturnType<typeof myPrivateTrips>>; paging: Paging }) {
  if (!rows.length) return null;
  return (
    <Card>
      <p className="mb-2 text-sm font-semibold">Past trips</p>
      <ul className="space-y-2" data-testid="private-history">
        {pageSlice(rows, paging).map((x) => (
          <li key={x.t.id} className="flex items-center justify-between gap-2 text-sm">
            <span><b>{x.p.originLabel} → {x.p.destLabel}</b><br /><span className="text-xs text-snow/50">{x.t.code} · {x.plate} · {when(x.t.departedAt ?? x.t.createdAt)} WAT</span></span>
            <span className="pill bg-fg/10 text-snow/70">{STATUS[x.t.status] ?? x.t.status}</span>
          </li>
        ))}
      </ul>
      <Pagination name="private" total={rows.length} page={paging.page} size={paging.size} className="mt-2" />
    </Card>
  );
}
