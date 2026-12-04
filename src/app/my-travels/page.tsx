import { Pagination } from "@/components/ui/Pagination";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import { InfoTip } from "@/components/ui/Tooltip";
import { getPassengerSession, myTravelReports } from "@/lib/directory";
import { decrypt } from "@/lib/crypto";
import { db, schema } from "@/db";
import { eq } from "drizzle-orm";
import { Logo } from "@/components/Logo";
import { TravelForm, PaxAuth, PaxLogout } from "./TravelForm";
import { aiOn } from "@/lib/ai/config";

export const dynamic = "force-dynamic";
export const metadata = { title: "My travels" };

export default async function MyTravelsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sess = await getPassengerSession();
  const paging = await pagingFor(null, await searchParams);
  if (!sess) {
    return (
      <main className="mx-auto max-w-md p-6">
        <Logo />
        <div className="card mt-5 p-5">
          <h1 className="text-lg font-semibold">My travels</h1>
          <div className="mt-4"><PaxAuth /></div>
        </div>
      </main>
    );
  }
  const [reports, parks, operators, ticketAi] = await Promise.all([
    myTravelReports(sess.phoneHash),
    db.select({ id: schema.parks.id, name: schema.parks.name, state: schema.parks.state }).from(schema.parks).where(eq(schema.parks.active, true)),
    db.select({ id: schema.tenants.id, name: schema.tenants.name }).from(schema.tenants).where(eq(schema.tenants.type, "company")),
    aiOn("ticketSnap"),
  ]);
  return (
    <main className="mx-auto max-w-2xl space-y-5 p-6">
      <div className="flex items-center justify-between"><Logo /><PaxLogout /></div>
      <section className="card p-5">
        <h1 className="flex items-center gap-1.5 text-lg font-semibold">Add a travel<InfoTip text="Only for parks that do not register you. A clerk will confirm it. Do not add a trip that already has a ticket." doc="apps#passenger" /></h1>
        <div className="mt-4"><TravelForm parks={parks} operators={operators} ai={{ ticket: ticketAi }} /></div>
      </section>
      <section className="card overflow-hidden">
        <h2 className="border-b border-fg/5 p-4 font-semibold">Your reports</h2>
        <ul>
          {pageSlice(reports, paging).map((r) => {
            let name = "";
            try { name = decrypt(r.nameEnc); } catch { /* */ }
            return (
              <li key={r.id} className="flex flex-wrap items-center gap-2 border-b border-fg/5 p-4 text-sm last:border-0">
                <span className="font-medium">{r.travelDate}</span>
                <span>{r.plate ?? "—"}{r.seat ? ` · seat ${r.seat}` : ""}</span>
                <span className={`pill ${r.status === "confirmed" ? "bg-safe/15 text-safe" : r.status === "rejected" ? "bg-alert/10 text-alert" : "bg-amber/15 text-amber"}`}>{r.status.replace("_", " ")}</span>
                {r.rejectReason && <span className="text-xs text-snow/50">{r.rejectReason}</span>}
              </li>
            );
          })}
          {reports.length === 0 && <li className="p-6 text-center text-snow/50">No travels added yet.</li>}
        </ul>
        <div className="px-4 pb-4"><Pagination total={reports.length} page={paging.page} size={paging.size} /></div>
      </section>
    </main>
  );
}
