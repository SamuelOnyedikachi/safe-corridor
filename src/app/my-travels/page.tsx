import { getPassengerSession, myTravelReports } from "@/lib/directory";
import { decrypt } from "@/lib/crypto";
import { db, schema } from "@/db";
import { eq } from "drizzle-orm";
import { Logo } from "@/components/Logo";
import { TravelForm, PaxAuth, PaxLogout } from "./TravelForm";
import { aiOn } from "@/lib/ai/config";

export const dynamic = "force-dynamic";
export const metadata = { title: "My travels" };

export default async function MyTravelsPage() {
  const sess = await getPassengerSession();
  if (!sess) {
    return (
      <main className="mx-auto max-w-md p-6">
        <Logo />
        <div className="card mt-5 p-5">
          <h1 className="text-lg font-semibold">My travels</h1>
          <p className="mt-1 text-sm text-ink/60">Sign in with your phone to add a journey when the park did not register a manifest with us, or to see travels you have already added.</p>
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
        <h1 className="text-lg font-semibold">Add a travel</h1>
        <p className="mt-1 text-sm text-ink/60">Use this when you travelled with a park that does not file a manifest here. A clerk will confirm it. Do not add a trip that already has a ticket from the park.</p>
        <div className="mt-4"><TravelForm parks={parks} operators={operators} ai={{ ticket: ticketAi }} /></div>
      </section>
      <section className="card overflow-hidden">
        <h2 className="border-b border-black/5 p-4 font-semibold">Your reports</h2>
        <ul>
          {reports.map((r) => {
            let name = "";
            try { name = decrypt(r.nameEnc); } catch { /* */ }
            return (
              <li key={r.id} className="flex flex-wrap items-center gap-2 border-b border-black/5 p-4 text-sm last:border-0">
                <span className="font-medium">{r.travelDate}</span>
                <span>{r.plate ?? "—"}{r.seat ? ` · seat ${r.seat}` : ""}</span>
                <span className={`pill ${r.status === "confirmed" ? "bg-safe/15 text-safe" : r.status === "rejected" ? "bg-alert/10 text-alert" : "bg-amber/15 text-amber"}`}>{r.status.replace("_", " ")}</span>
                {r.rejectReason && <span className="text-xs text-ink/50">{r.rejectReason}</span>}
              </li>
            );
          })}
          {reports.length === 0 && <li className="p-6 text-center text-ink/50">No travels added yet.</li>}
        </ul>
      </section>
    </main>
  );
}
