import { getActiveViewer } from "@/lib/guard";
import { financeScope } from "@/lib/financeScope";
import { statements } from "@/lib/settlement";
import { audit } from "@/lib/audit";
import { requestIp } from "@/lib/net";

export const dynamic = "force-dynamic";
const cell = (x: unknown) => { const s = String(x ?? ""); return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s; };

export async function GET(req: Request) {
  const v = await getActiveViewer();
  if (!v) return new Response("Unauthorized", { status: 401 });
  const scope = financeScope(v);
  if (scope === undefined) return new Response("Forbidden", { status: 403 });
  const rows = await statements(scope, 2000);
  const head = "service_date,operator,fares,online_gross_naira,cash_gross_naira,fee_naira,net_payout_naira,status,payout_ref";
  const body = rows.map(({ s, operator }) => [s.serviceDate, operator, s.fares, s.onlineGrossKobo / 100, s.cashGrossKobo / 100, s.feeKobo / 100, s.netPayoutKobo / 100, s.status, s.payoutRef].map(cell).join(","));
  await audit(v.user.id, "finance_export", "settlement", null, `${rows.length} rows`, requestIp(req));
  return new Response([head, ...body].join("\n") + "\n", { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="settlements.csv"` } });
}
