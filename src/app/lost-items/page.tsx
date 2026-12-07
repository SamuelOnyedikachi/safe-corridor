import { redirect } from "next/navigation";
import Link from "next/link";
import { getActiveViewer } from "@/lib/guard";
import { AdminPage, Badge } from "@/components/admin/ui";
import { canSeeLostItems, lostForOperator } from "@/lib/lostItems";
import { LOST_STATUS } from "@/lib/lostItems.labels";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";
export const metadata = { title: "Left items" };

const TZ = "Africa/Lagos";
const when = (iso: string) => new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: TZ }).format(new Date(iso));

/** Operators (and the platform) see left-item requests for their own vehicles. Names are first names only; no phones. */
export default async function LostItemsPage() {
  const v = await getActiveViewer();
  if (!v) redirect("/login?next=/lost-items");
  if (!canSeeLostItems(v)) redirect("/");
  const rows = await lostForOperator(v);
  await audit(v.user.id, "lost_item_list", "lost_item", null, `${rows.length}`, null);
  return (
    <AdminPage v={v} active="/lost-items" title="Left items" info={{ text: "Requests from riders who left something in one of your vehicles. Phone numbers stay hidden.", doc: "everyday-rides#lost-items" }}>
      <section className="sc-panel overflow-hidden">
        {rows.length === 0 ? <p className="p-10 text-center text-sm text-snow/50">No left-item requests for your vehicles.</p> : (
          <table className="w-full text-sm">
            <thead><tr className="text-left text-[11px] uppercase tracking-[.08em] text-snow/45"><th className="p-3">Item</th><th className="p-3">Vehicle</th><th className="p-3">Rider</th><th className="p-3">Driver</th><th className="p-3">Sent</th><th className="p-3">Status</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-fg/[0.06] hover:bg-fg/[0.03]">
                  <td className="p-3"><Link href={`/rides/lost/${r.id}`} className="font-semibold hover:underline">{r.item}</Link></td>
                  <td className="p-3 font-mono text-xs">{r.plate ?? "—"}</td>
                  <td className="p-3">{r.reporterFirst}</td>
                  <td className="p-3">{r.driverFirst}</td>
                  <td className="p-3 tabular text-snow/60">{when(r.createdAt)}</td>
                  <td className="p-3"><Badge tone={r.abuse ? "bad" : r.status === "open" ? "warn" : "ok"}>{LOST_STATUS[r.status] ?? r.status}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </AdminPage>
  );
}
