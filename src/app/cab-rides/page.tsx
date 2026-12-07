import { redirect } from "next/navigation";
import Link from "next/link";
import { inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { getActiveViewer } from "@/lib/guard";
import { AdminPage, Badge, Field, Panel } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/ActionForm";
import { DEFAULT_FARE, ridesForOperator } from "@/lib/rides";
import { RIDE_STATUS, naira } from "@/lib/rides.labels";
import { saveFare } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Cab rides" };

const when = (iso: string) => new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(new Date(iso));
const tone = (s: string) => (s === "completed" ? "ok" : ["cancelled", "expired"].includes(s) ? "mute" : s === "in_progress" ? "info" : "warn") as "ok" | "mute" | "info" | "warn";

/** Operators set their cab fare (base + per km) and see their cab rides. */
export default async function CabRidesPage() {
  const v = await getActiveViewer();
  if (!v) redirect("/login?next=/cab-rides");
  const adminOf = v.memberships.filter((m) => m.role === "owner_admin").map((m) => m.tenantId);
  if (!v.isSuperAdmin && !v.memberships.some((m) => ["owner_admin", "control_operator"].includes(m.role))) redirect("/");
  const [fares, rides] = await Promise.all([adminOf.length ? db.select().from(schema.rideFares).where(inArray(schema.rideFares.tenantId, adminOf)) : Promise.resolve([]), ridesForOperator(v)]);
  const names = new Map(v.memberships.map((m) => [m.tenantId, m.tenantName]));
  const n = (k: number) => String(Math.round(k / 100));
  return (
    <AdminPage v={v} active="/cab-rides" title="Cab rides" info={{ text: "Rides booked through Get a ride with your drivers. Each accepted ride is also a tracked trip in the Control room.", doc: "get-a-ride#operators" }}>
      {[...new Set(adminOf)].map((tid) => {
        const f = fares.find((x) => x.tenantId === tid) ?? DEFAULT_FARE;
        return (
          <Panel key={tid} title={`Fare · ${names.get(tid) ?? "Operator"}`} hint={`Now ${naira(f.baseKobo)} + ${naira(f.perKmKobo)}/km`}>
            <ActionForm action={saveFare} className="grid gap-3 sm:grid-cols-4 sm:items-end">
              <input type="hidden" name="tenantId" value={tid} />
              <Field label="Base fare (₦)"><input name="base" inputMode="numeric" defaultValue={n(f.baseKobo)} className="dark-field" required /></Field>
              <Field label="Per km (₦)"><input name="perKm" inputMode="numeric" defaultValue={n(f.perKmKobo)} className="dark-field" required /></Field>
              <Field label="Minimum (₦)"><input name="min" inputMode="numeric" defaultValue={n(f.minKobo)} className="dark-field" required /></Field>
              <button className="btn btn-mint">Save fare</button>
            </ActionForm>
          </Panel>
        );
      })}
      <section className="sc-panel overflow-hidden">
        {rides.length === 0 ? <p className="p-10 text-center text-sm text-snow/50">No cab rides yet.</p> : (
          <table className="w-full text-sm">
            <thead><tr className="text-left text-[11px] uppercase tracking-[.08em] text-snow/45"><th className="p-3">When</th><th className="p-3">Trip</th><th className="p-3">From → to</th><th className="p-3">Driver</th><th className="p-3">Fare</th><th className="p-3">Status</th></tr></thead>
            <tbody>
              {rides.map((r) => (
                <tr key={r.id} className="border-t border-fg/[0.06]">
                  <td className="p-3 tabular text-snow/60">{when(r.at)}</td>
                  <td className="p-3">{r.code ? <Link href={`/control?trip=${r.tripId}`} className="font-mono text-xs hover:underline">{r.code}</Link> : "—"}</td>
                  <td className="max-w-[280px] truncate p-3">{r.from} → {r.to}</td>
                  <td className="p-3">{r.driver ?? "—"}{r.plate ? <span className="ml-1.5 font-mono text-xs text-snow/50">{r.plate}</span> : null}</td>
                  <td className="p-3 tabular">{naira(r.fareKobo)} <span className="text-xs text-snow/45">{r.payment}</span></td>
                  <td className="p-3"><Badge tone={tone(r.status)}>{RIDE_STATUS[r.status] ?? r.status}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </AdminPage>
  );
}
