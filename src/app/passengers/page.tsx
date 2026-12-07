import Link from "next/link";
import { requireViewer } from "@/lib/guard";
import { canSeeDirectory as canNav } from "@/lib/permissions";
import { AdminPage, Panel, Badge, Empty, Field } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/ActionForm";
import { searchPassengers, listPendingReports, directoryScope, canSeeDirectory, passengerProfile, maskName } from "@/lib/directory";
import { decrypt } from "@/lib/crypto";
import { clientIp } from "@/lib/auth";
import { formatNaira } from "@/lib/money";
import { reviewTravel } from "./actions";
import { inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { Pagination } from "@/components/ui/Pagination";
import { BackLink } from "@/components/ui/BackLink";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import { PassengerProfileModal } from "@/components/directory/PassengerProfileModal";

export const dynamic = "force-dynamic";
export const metadata = { title: "Passengers" };

export default async function PassengersPage({ searchParams }: { searchParams: Promise<{ q?: string; from?: string; to?: string; id?: string; operator?: string; status?: string; method?: string; paid?: string; nin?: string; page?: string; size?: string; pending_page?: string }> }) {
  const v = await requireViewer((x) => canNav(x), "/passengers");
  const sp = await searchParams;
  const scope = await directoryScope(v);
  if (!canSeeDirectory(scope)) {
    return <AdminPage v={v} active="/passengers" title="Passengers"><Empty>No access.</Empty></AdminPage>;
  }
  const ip = await clientIp();
  const paging = await pagingFor(v, sp), pendingPaging = await pagingFor(v, sp, "pending");
  const result = await searchPassengers(v, { q: sp.q, from: sp.from, to: sp.to, operator: sp.operator, status: sp.status, method: sp.method, paid: sp.paid === "1", nin: sp.nin === "unverified" ? "unverified" : undefined, limit: paging.size, offset: paging.offset }, ip);
  const chips = [sp.status && `Status: ${sp.status}`, sp.method && `Paid by ${sp.method}`, sp.paid === "1" && "With fares", sp.nin === "unverified" && "NIN not verified", sp.operator && "One operator"].filter(Boolean) as string[];
  const pending = scope.kind === "agency" ? [] : await listPendingReports(v);
  const profile = sp.id ? await passengerProfile(v, sp.id, ip) : null;
  const qs = (extra: Record<string, string | undefined> = {}, drop: string[] = []) => {
    const q = new URLSearchParams();
    for (const [k, val] of Object.entries({ ...sp, from: "from" in result ? result.from : sp.from, to: "to" in result ? result.to : sp.to, ...extra })) if (val && !drop.includes(k)) q.set(k, val);
    const str = q.toString(); return str ? `/passengers?${str}` : "/passengers";
  };
  const closeProfileHref = qs({}, ["id"]);
  const hinted = pending.map((r) => r.tripId).filter((x): x is string => !!x);
  const tripCodes = new Map(hinted.length ? (await db.select({ id: schema.trips.id, code: schema.trips.code }).from(schema.trips).where(inArray(schema.trips.id, hinted))).map((t) => [t.id, t.code]) : []);
  return (
    <AdminPage v={v} active="/passengers" title="Passenger directory" wide>
      <Panel title="Search" info={{ text: "Searches and profile views are audited. Names, phones and NIN are masked in the list. There is no public list.", doc: "manifests-privacy#masking" }}>
        <form className="flex flex-wrap items-end gap-2">
          <Field label="Name, phone, NIN, plate or trip code"><input name="q" defaultValue={sp.q ?? ""} className="dark-field !w-64" placeholder="At least 2 characters to narrow" /></Field>
          <Field label="From"><input type="date" name="from" defaultValue={result.from} className="dark-field" /></Field>
          <Field label="To"><input type="date" name="to" defaultValue={result.to} className="dark-field" /></Field>
          <button className="btn btn-mint btn-sm">Search</button>
        </form>
      </Panel>
      {pending.length > 0 && (
        <Panel title="Self-reported travels to review">
          <ul className="space-y-3 text-sm">
            {pageSlice(pending, pendingPaging).map((r) => {
              let name = "—";
              try { name = maskName(decrypt(r.nameEnc)); } catch { /* */ }
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-fg/5 p-3">
                  <span className="font-medium">{name}</span>
                  <span className="text-snow/50">{r.travelDate} · {r.plate ?? "no plate"}{r.seat ? ` · seat ${r.seat}` : ""}</span>
                  <Badge tone="warn">self-reported</Badge>
                  {r.aiAssisted && <Badge tone="info">ticket read by AI, check it</Badge>}
                  {r.tripId && tripCodes.get(r.tripId) && <span className="text-xs text-snow/60">AI trip match: <Link href={`/park/trips/${r.tripId}`} className="underline">{tripCodes.get(r.tripId)}</Link></span>}
                  <div className="ml-auto flex gap-2">
                    <ActionForm action={reviewTravel.bind(null, r.id, "confirmed")}><button className="btn btn-mint btn-sm">Confirm</button></ActionForm>
                    <ActionForm action={reviewTravel.bind(null, r.id, "rejected")} className="flex gap-1"><input name="reason" placeholder="Reason" className="dark-field !w-40 !py-1" /><button className="btn btn-ghost btn-sm">Reject</button></ActionForm>
                  </div>
                </li>
              );
            })}
          </ul>
          <Pagination name="pending" total={pending.length} page={pendingPaging.page} size={pendingPaging.size} className="mt-3" />
        </Panel>
      )}
      {(chips.length > 0 || sp.status || sp.method || sp.paid || sp.nin) && <div className="flex flex-wrap items-center gap-2"><BackLink fallback="/reports" />{chips.map((c) => <Badge key={c} tone="info">{c}</Badge>)}{scope.kind === "incidents" && <Badge tone="warn">Trips with an active alarm only</Badge>}</div>}
      <Panel title="Results" hint={`${"total" in result ? result.total : 0}`}>
        {"error" in result && result.error && <p className="text-sm text-alert">{result.error}</p>}
        {"rows" in result && result.rows.length === 0 && <Empty>No passengers found.</Empty>}
        {"rows" in result && result.rows.length > 0 && (
          <table className="sc-table w-full text-sm">
            <thead><tr><th>Name</th><th>Phone</th><th>Trip</th><th>Seat</th><th>NIN</th><th>Checks</th><th>Fare</th><th></th></tr></thead>
            <tbody>{result.rows.map((r) => (
              <tr key={r.id}>
                <td>{r.name}</td><td className="tabular">{r.phone}</td>
                <td>{r.code} <span className="text-snow/45">{r.origin} → {r.destination}</span></td>
                <td className="tabular">{r.seat}</td>
                <td className="tabular">{r.nin ? <>{r.nin} {r.ninVerified ? <Badge tone="ok">verified</Badge> : null}</> : <span className="text-snow/40">not given</span>}</td>
                <td className="text-xs text-snow/60">L{r.level}{r.checks.length ? ` · ${r.checks.join(", ")}` : ""}</td>
                <td className="tabular">{formatNaira(r.fareKobo)}</td>
                <td><Link href={qs({ id: r.id })} className="text-mint">View</Link></td>
              </tr>
            ))}</tbody>
          </table>
        )}
        {"total" in result && <Pagination total={result.total} page={paging.page} size={paging.size} className="mt-3" />}
      </Panel>
      {profile && "p" in profile && profile.p && (
        <PassengerProfileModal closeHref={closeProfileHref} profile={{
          name: profile.p.name,
          phone: profile.p.phone ?? "—",
          nokName: profile.p.nokName,
          nokPhone: profile.p.nokPhone || "—",
          nokRelationship: profile.p.nokRelationship,
          nin: profile.p.ninMasked ? `${profile.p.ninMasked}${profile.p.ninVerified ? " · verified" : " · not verified"}` : "Not given (optional)",
          checks: `L${profile.p.level}${profile.p.checks.length ? ` · ${profile.p.checks.join(", ")}` : " · none"}${profile.p.photoIdType ? ` · ID: ${profile.p.photoIdType.replace("_", " ")}` : ""}`,
          trip: profile.trip ? `${profile.trip.code} · ${profile.trip.origin} → ${profile.trip.destination} · ${profile.trip.plate}` : "—",
          tripHref: profile.trip ? `/trips/${profile.trip.id}/manifest` : null,
          fare: `${formatNaira(profile.p.fareKobo)} ${profile.p.paymentMethod ?? ""}${profile.p.paymentRef ? ` · ${profile.p.paymentRef}` : ""}`.trim(),
        }} />
      )}
      {profile && "error" in profile && profile.error && <p className="text-sm text-alert">{profile.error}</p>}
    </AdminPage>
  );
}
