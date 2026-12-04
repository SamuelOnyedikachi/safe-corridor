import { sql } from "drizzle-orm";
import { db } from "@/db";
import { addDays, lagosDate } from "@/lib/schedules";
import { formatNaira } from "@/lib/money";
import { getAiSettings } from "./config";
import { runAi, type AiActor } from "./run";
import { mockTextAnswer } from "./mock";

/**
 * Settlement anomaly flags (statistical): per origin park and day, cash fares and cancellations after payment, compared with that
 * park's own previous 28 days (robust z-score from median and MAD). Only aggregates, never passenger details.
 */
export type DayStat = { parkId: string; park: string; tenantIds: string[]; day: string; cashKobo: number; cashFares: number; paidCancels: number };
export type SettlementFlag = { park: string; day: string; metric: string; value: string; usual: string; z: number; explanation: string | null };

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2) : 0; };

export function robustZ(value: number, history: number[]): number | null {
  if (history.length < 7) return null;
  const m = median(history), mad = median(history.map((x) => Math.abs(x - m)));
  const spread = 1.4826 * mad || Math.max(1, Math.abs(m) * 0.1);
  return (value - m) / spread;
}

export async function dailyStats(tenantIds: string[] | null, days = 35): Promise<DayStat[]> {
  const since = addDays(lagosDate(new Date()), -days);
  const scope = tenantIds ? (tenantIds.length ? sql`and t.tenant_id in (${sql.join(tenantIds.map((t) => sql`${t}::uuid`), sql`, `)})` : sql`and false`) : sql``;
  const rows = await db.execute<{ park_id: string; park: string; tenant_ids: string[]; day: string; cash_kobo: number; cash_fares: number; paid_cancels: number }>(sql`
    with d as (
      select t.park_id, t.tenant_id, to_char(t.scheduled_at at time zone 'Africa/Lagos', 'YYYY-MM-DD') as day,
        coalesce(sum(p.fare_paid_kobo) filter (where p.payment_method = 'cash'), 0)::bigint as cash_kobo,
        count(*) filter (where p.payment_method = 'cash')::int as cash_fares, 0 as paid_cancels
      from trips t join passengers p on p.trip_id = t.id
      where t.park_id is not null and t.scheduled_at >= ${since}::date - interval '1 day' ${scope}
      group by 1, 2, 3
      union all
      select t.park_id, t.tenant_id, to_char(t.scheduled_at at time zone 'Africa/Lagos', 'YYYY-MM-DD'), 0, 0, count(*)::int
      from bookings b join trips t on t.id = b.trip_id
      where b.status = 'cancelled' and b.paid_at is not null and t.park_id is not null and t.scheduled_at >= ${since}::date - interval '1 day' ${scope}
      group by 1, 2, 3
    )
    select d.park_id, pk.name as park, array_agg(distinct d.tenant_id) as tenant_ids, d.day, sum(cash_kobo)::bigint as cash_kobo, sum(cash_fares)::int as cash_fares, sum(paid_cancels)::int as paid_cancels
    from d join parks pk on pk.id = d.park_id group by d.park_id, pk.name, d.day order by d.day`);
  return rows.map((r) => ({ parkId: r.park_id, park: r.park, tenantIds: r.tenant_ids, day: r.day, cashKobo: Number(r.cash_kobo), cashFares: Number(r.cash_fares), paidCancels: Number(r.paid_cancels) }));
}

export function flagDays(stats: DayStat[], zMin: number, lastDays = 7): SettlementFlag[] {
  const byPark = new Map<string, DayStat[]>();
  for (const s of stats) byPark.set(s.parkId, [...(byPark.get(s.parkId) ?? []), s]);
  const cutoff = addDays(lagosDate(new Date()), -lastDays);
  const out: SettlementFlag[] = [];
  for (const days of byPark.values()) {
    days.sort((a, b) => a.day.localeCompare(b.day));
    for (let i = 0; i < days.length; i++) {
      const d = days[i]!;
      if (d.day < cutoff) continue;
      const hist = days.slice(Math.max(0, i - 28), i);
      const zc = robustZ(d.cashKobo, hist.map((h) => h.cashKobo));
      if (zc != null && Math.abs(zc) >= zMin) out.push({ park: d.park, day: d.day, metric: zc < 0 ? "Cash total unusually low" : "Cash total unusually high", value: formatNaira(d.cashKobo), usual: formatNaira(Math.round(median(hist.map((h) => h.cashKobo)))), z: Math.round(zc * 10) / 10, explanation: null });
      const zr = robustZ(d.paidCancels, hist.map((h) => h.paidCancels));
      if (d.paidCancels >= 3 && zr != null && zr >= zMin) out.push({ park: d.park, day: d.day, metric: "Many cancellations after payment", value: String(d.paidCancels), usual: String(median(hist.map((h) => h.paidCancels))), z: Math.round(zr * 10) / 10, explanation: null });
    }
  }
  return out.sort((a, b) => b.day.localeCompare(a.day) || Math.abs(b.z) - Math.abs(a.z));
}

export async function settlementFlags(tenantIds: string[] | null) {
  const s = await getAiSettings();
  return flagDays(await dailyStats(tenantIds), s.settlementZ);
}

/** Optional plain-language explanation (aggregates only). Falls back to a template. */
export async function explainFlag(f: SettlementFlag, actor: AiActor): Promise<string> {
  const facts = JSON.stringify({ park: f.park, day: f.day, metric: f.metric, value: f.value, usual: f.usual, z: f.z });
  const out = await runAi("settlementFlags", actor, facts.length, (p) => p.text({ task: "settlement", system: "You help a finance officer at a Nigerian transport platform. Two or three plain sentences, no speculation about people.", prompt: `Explain what this flag means and what to check before settling.\n<facts>${facts}</facts>`, maxTokens: 160 }));
  return out.ok && out.value.trim() ? out.value.trim().slice(0, 600) : mockTextAnswer("settlement", `<facts>${facts}</facts>`);
}
