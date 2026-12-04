import { redirect } from "next/navigation";
import { requireViewer } from "@/lib/guard";
import { financeScope } from "@/lib/financeScope";
import { ledgerTotals, statements } from "@/lib/settlement";
import { formatNaira } from "@/lib/money";
import { getSettings } from "@/lib/settings";
import { providerName, providerProblems } from "@/lib/payments";
import { AdminPage, Panel, Badge } from "@/components/admin/ui";
import { addDays, lagosDate } from "@/lib/schedules";
import { RunForm } from "./RunForm";
import { isFinance } from "@/lib/permissions";
import { aiFlags } from "@/lib/ai/config";
import { settlementFlags } from "@/lib/ai/settlement";
import { ActionForm } from "@/components/admin/ActionForm";
import { explainFlagAction } from "@/app/admin/ai/actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Finance" };

export default async function FinancePage() {
  const v = await requireViewer(undefined, "/finance");
  const scope = financeScope(v);
  if (scope === undefined) redirect("/forbidden");
  const [tot, rows, s] = await Promise.all([ledgerTotals(scope), statements(scope, 90), getSettings()]);
  const problems = providerProblems();
  const canRun = v.isSuperAdmin || isFinance(v);
  const ai = await aiFlags("settlementFlags", "assistant");
  const flags = ai.settlementFlags ? await settlementFlags(scope ?? null).catch(() => []) : null;
  return (
    <AdminPage v={v} active="/finance" title="Finance" subtitle={`Platform fee ${(s.feeBps / 100).toFixed(2)}% per fare · payments via ${providerName()}${scope ? " · your organisation only" : ""}`}
      actions={<a href="/api/finance/statements.csv" className="btn btn-ghost btn-sm">Export CSV</a>}>
      <div className="grid gap-3 sm:grid-cols-4">
        {([["Fares recorded", String(tot.fares)], ["Gross fares", formatNaira(tot.gross)], ["Platform fees", formatNaira(tot.fee)], ["Fees not yet settled", formatNaira(tot.pending)]] as const).map(([l, n]) => (
          <div key={l} className="sc-panel p-4"><p className="text-xs text-snow/50">{l}</p><p className="mt-1 text-xl font-semibold tabular">{n}</p></div>
        ))}
      </div>
      {problems.length > 0 && <Panel title="Payment provider"><ul className="list-disc pl-5 text-sm text-amber">{problems.map((p) => <li key={p}>{p}</li>)}</ul></Panel>}
      {canRun && <Panel title="Settlement" hint="Runs automatically after 02:00 WAT for the previous day. Online fares minus all fees are paid out (mock payout in mock mode; Paystack/Monnify payouts are marked for manual transfer)."><RunForm day={addDays(lagosDate(new Date()), -1)} /></Panel>}
      {flags && (
        <Panel title="Unusual days" hint="Per origin park, compared with that park's own previous 28 days (last 7 days shown). Aggregates only." right={<span className="ai-pill">AI</span>}>
          {flags.length === 0 ? <p className="text-sm text-snow/50">Nothing unusual in the last 7 days.</p> : (
            <ul className="space-y-2 text-sm" data-ai="settlement-flags">
              {flags.slice(0, 20).map((f) => (
                <li key={`${f.park}-${f.day}-${f.metric}`} className="rounded-lg bg-black/20 p-2.5">
                  <div className="flex flex-wrap items-center gap-2"><Badge tone="warn">{f.metric}</Badge><b>{f.park}</b><span className="tabular text-snow/60">{f.day}</span><span className="tabular">{f.value}</span><span className="text-xs text-snow/45">usual {f.usual} · z {f.z}</span></div>
                  <ActionForm action={explainFlagAction.bind(null, JSON.stringify(f))} className="mt-1"><button className="text-xs text-sky underline">Explain (AI)</button></ActionForm>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-snow/45">A flag is a prompt to check the park's cash book, not a finding.</p>
        </Panel>
      )}
      <Panel title="Daily statements">
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="statements">
            <thead className="text-left text-xs text-snow/50"><tr><th className="py-2">Day</th><th>Operator</th><th className="text-right">Fares</th><th className="text-right">Online</th><th className="text-right">Cash</th><th className="text-right">Fee</th><th className="text-right">Net payout</th><th className="pl-4">Status</th><th className="pl-3">Payout ref</th></tr></thead>
            <tbody className="divide-y divide-white/5">
              {rows.map(({ s: r, operator }) => (
                <tr key={r.id}><td className="py-2 tabular">{r.serviceDate}</td><td>{operator}</td><td className="text-right tabular">{r.fares}</td><td className="text-right tabular">{formatNaira(r.onlineGrossKobo)}</td><td className="text-right tabular">{formatNaira(r.cashGrossKobo)}</td><td className="text-right tabular">{formatNaira(r.feeKobo)}</td><td className={`text-right tabular ${r.netPayoutKobo < 0 ? "text-amber" : ""}`}>{formatNaira(r.netPayoutKobo)}</td><td className="pl-4"><Badge tone={r.status === "paid" ? "ok" : r.status === "failed" ? "bad" : "mute"}>{r.status}</Badge></td><td className="pl-3 text-xs text-snow/50">{r.payoutRef ?? "—"}</td></tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={9} className="py-6 text-center text-snow/45">No statements yet. They appear after the first settlement run.</td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>
    </AdminPage>
  );
}
