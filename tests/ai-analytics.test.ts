/**
 * The assistant as an analyst (t106u): counts, rankings, totals, averages, rates and trends are computed in SQL by
 * query_metrics over every record the viewer may see; list tools say "showing X of Y"; answers lead with the name and the
 * number; tenant scoping and permissions match the pages; no personal data leaves the database; and a model that reaches
 * for a list tool, invents a number or asks for several computations is handled. The provider is the deterministic mock
 * (or a stub on top of it); a few questions also run live against Replicate when REPLICATE_API_TOKEN is set.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { sql as rawSql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import type { Viewer } from "@/lib/auth";
import { encrypt, hmac } from "@/lib/crypto";
import { invalidateSettings } from "@/lib/settings";
import { getProvider, resetProvider, type AiProvider } from "@/lib/ai/provider";
import { AI_DEFAULTS, invalidateAiSettings, saveAiSettings } from "@/lib/ai/config";
import { composeMetricAnswer, isAnalyticQuestion, normalizeSpec, numbersGrounded, parseAnalytic, type MetricSpec } from "@/lib/ai/metrics";
import { routeQuestion } from "@/lib/ai/copilotShared";

type M = Viewer["memberships"][number];
const mem = (role: string, tenantId: string, tenantName = "x", tenantType = "company"): M => ({ role, tenantId, tenantName, tenantType }) as unknown as M;
const viewer = (id: string, memberships: M[] = [], over: Partial<Viewer> = {}): Viewer =>
  ({ user: { id, accountType: "staff", displayName: "T" }, isSuperAdmin: false, memberships, ...over }) as unknown as Viewer;

/* ------------------------------------------------------------- routing (pure) ------------------------------------------------------------- */

/** 20 realistic analytical questions and the computation each must map to. */
const CASES: [string, Partial<MetricSpec> & { tool?: string }][] = [
  ["Which vehicle operator has the highest fleet?", { entity: "vehicles", measure: "count", groupBy: "operator", order: "desc" }],
  ["which operator has the most vehicles", { entity: "vehicles", measure: "count", groupBy: "operator", order: "desc" }],
  ["Top 3 operators by fleet size", { entity: "vehicles", groupBy: "operator", limit: 3 }],
  ["Which operator has the smallest fleet?", { entity: "vehicles", groupBy: "operator", order: "asc" }],
  ["How many vehicles do we have?", { entity: "vehicles", measure: "count", groupBy: undefined }],
  ["How many seats in total across the fleet?", { entity: "vehicles", measure: "seats" }],
  ["Vehicles by insurance status", { entity: "vehicles", groupBy: "insurance" }],
  ["How many trips this week?", { entity: "trips", measure: "count", period: "week", groupBy: undefined }],
  ["Which route carried the most passengers this month?", { entity: "trips", measure: "passengers", groupBy: "route", period: "month" }],
  ["What's the on-time rate by operator?", { entity: "trips", measure: "on_time_rate", groupBy: "operator" }],
  ["Which route has the worst on-time rate?", { entity: "trips", measure: "on_time_rate", groupBy: "route", order: "asc" }],
  ["Average departure delay this week", { entity: "trips", measure: "avg_delay_min", period: "week" }],
  ["Incidents by type this month", { entity: "incidents", measure: "count", groupBy: "type", period: "month" }],
  ["Which route has the most incidents?", { entity: "incidents", groupBy: "route", order: "desc" }],
  ["Incident trend over the last 30 days", { entity: "incidents", groupBy: "day", period: "month" }],
  ["Which day had the most incidents this week?", { entity: "incidents", groupBy: "day", period: "week", top: true }],
  ["How many high severity incidents this week?", { entity: "incidents", filters: { severity: "high" }, period: "week" }],
  ["Average time to acknowledge incidents by operator", { entity: "incidents", measure: "avg_ack_min", groupBy: "operator" }],
  ["Total net payout this month", { entity: "settlements", measure: "net_payout", period: "month" }],
  ["Which operator earned the most revenue this month?", { entity: "settlements", measure: "gross", groupBy: "operator" }],
  ["Compare passengers this week with last week", { entity: "trips", measure: "passengers", period: "week", compare: true }],
  ["How many motor parks per zone?", { entity: "parks", groupBy: "zone" }],
  ["Which operator has the most drivers?", { entity: "drivers", groupBy: "operator" }],
];

describe("analyst router (pure)", () => {
  it.each(CASES)("%s", (q, want) => {
    expect(isAnalyticQuestion(q) || !!parseAnalytic(q)).toBe(true);
    const s = parseAnalytic(q);
    expect(s, q).not.toBeNull();
    for (const [k, v] of Object.entries(want)) {
      if (k === "filters") expect(s!.filters).toMatchObject(v as object);
      else expect((s as unknown as Record<string, unknown>)[k], `${q} → ${k}`).toEqual(v);
    }
    const call = routeQuestion(q);
    expect(call?.tool).toBe("query_metrics");
  });
  it("keeps plain lists and how-to questions away from analytics", () => {
    expect(routeQuestion("List open incidents this week")?.tool).toBe("list_incidents");
    expect(routeQuestion("Show delayed trips today")?.tool).toBe("delayed_trips");
    expect(routeQuestion("Where do I set driver details?")).toBeNull();
    expect(routeQuestion("How do I start a departure?")).toBeNull();
    expect(routeQuestion("How many operators are in the north?")?.tool).toBe("count_operators");
  });
  it("follow-ups build on the previous computation", () => {
    const prev = parseAnalytic("Which operator has the largest fleet?")!;
    expect(parseAnalytic("and the smallest?", prev)).toMatchObject({ entity: "vehicles", groupBy: "operator", order: "asc" });
    const inc = parseAnalytic("Incidents by type this month")!;
    expect(parseAnalytic("what about this week?", inc)).toMatchObject({ entity: "incidents", groupBy: "type", period: "week" });
    expect(parseAnalytic("by route", inc)).toMatchObject({ entity: "incidents", groupBy: "route", period: "month" });
  });
  it("validates specs: unknown entities and groupings are rejected, junk measures fall back, limits are capped", () => {
    expect(normalizeSpec({ entity: "users", measure: "count" }).ok).toBe(false);
    expect(normalizeSpec({ entity: "vehicles", groupBy: "password" }).ok).toBe(false);
    expect(normalizeSpec({ entity: "vehicles", groupBy: "company" })).toMatchObject({ ok: true, spec: { groupBy: "operator" } });
    const n = normalizeSpec({ entity: "trips", measure: "1; drop table trips", limit: 9999 });
    expect(n).toMatchObject({ ok: true, spec: { measure: "count", limit: 20, period: "month" } });
    expect(normalizeSpec({ entity: "vehicles", filters: { password: "x", operator: "GUO" } })).toMatchObject({ ok: true, spec: { filters: { operator: "GUO" } } });
  });
  it("writes the direct answer first: name, number, share, runner-up, scope", () => {
    const t = composeMetricAnswer({ spec: parseAnalytic("which operator has the largest fleet")!, scopeLabel: "across all operators", periodLabel: null, overall: 130, overallN: 130, groupCount: 12,
      groups: [{ label: "GUO Transport", value: 24 }, { label: "ABC Transport", value: 19 }, { label: "Chisco", value: 15 }] });
    expect(t).toMatch(/^GUO Transport has the largest fleet: 24 vehicles, 18\.5% of the 130 vehicles across all operators\. Next: ABC Transport \(19\) and Chisco \(15\)\. 12 operators compared\.$/);
  });
  it("only accepts model numbers that appear in the results", () => {
    expect(numbersGrounded("GUO Transport has 24 vehicles (18.5% of 130).", `{"rows":[["GUO Transport","24","18.5%"]],"answer":"of the 130 vehicles"}`)).toBe(true);
    expect(numbersGrounded("GUO Transport has 31 vehicles.", `{"rows":[["GUO Transport","24"]]}`)).toBe(false);
    expect(numbersGrounded("Top 3: GUO with 1,240 trips.", `{"answer":"1,240 trips"}`)).toBe(true);
  });
});

/* ------------------------------------------------------------------ DB ------------------------------------------------------------------ */

describe("DB: analytics tools and the analyst answer loop", () => {
  const t: Record<string, string> = {};
  const u: Record<string, string> = {};
  const DAY = 86_400_000;
  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    await db.execute(rawSql`truncate tenants, users, audit_log, outbox, platform_settings, ai_calls, ai_embeddings, message_attachments, ai_chat_sessions restart identity cascade`);
    invalidateSettings(); invalidateAiSettings();
    process.env.AI_PROVIDER = "mock"; resetProvider();
    for (const [k, name, state] of [["kano", "Sabon Gari Motors", "Kano"], ["lagos", "Ojota Express", "Lagos State"], ["jos", "Plateau Riders", "plateau"]] as const) {
      t[k] = (await db.insert(schema.tenants).values({ name, slug: `an-${k}`, type: "company", state }).returning())[0]!.id;
    }
    t.agency = (await db.insert(schema.tenants).values({ name: "Police Command", slug: "an-police", type: "agency" }).returning())[0]!.id;
    for (const k of ["super", "owner", "lagosowner", "control", "driver", "central", "finance", "agent", "clerk"]) {
      u[k] = (await db.insert(schema.users).values({ username: `an-${k}`, displayName: `Analyst ${k}`, passwordHash: "x", accountType: "staff", isSuperAdmin: k === "super" }).returning())[0]!.id;
    }
    await saveAiSettings({ ...AI_DEFAULTS, perUserPerHour: 500 }, u.super!);
    await db.insert(schema.drivers).values([{ userId: u.driver!, tenantId: t.kano!, licenseExpires: "2020-01-01" }]);
    // Fleets: Lagos 8, Kano 5, Jos 2 (15 active) plus one inactive Lagos bus that must not count.
    const veh: Record<string, string[]> = { kano: [], lagos: [], jos: [] };
    for (const [k, n] of [["kano", 5], ["lagos", 8], ["jos", 2]] as const) {
      for (let i = 0; i < n; i++) veh[k]!.push((await db.insert(schema.vehicles).values({ tenantId: t[k]!, plate: `${k.toUpperCase()}-${100 + i}-AA`, seats: 18, kind: i % 3 ? "bus" : "coaster", insuranceExpires: i === 0 ? "2020-01-01" : "2099-01-01" }).returning())[0]!.id);
    }
    await db.insert(schema.vehicles).values({ tenantId: t.lagos!, plate: "LAGOS-OLD-AA", seats: 14, active: false });
    const route: Record<string, string> = {};
    for (const k of ["kano", "lagos", "jos"]) route[k] = (await db.insert(schema.routes).values({ tenantId: t[k]!, name: `${k} – Abuja`, origin: k, destination: "Abuja", path: [[7, 9], [7.1, 9.1]], expectedMinutes: 300 }).returning())[0]!.id;
    // Trips over the last 6 days: Lagos 6 (2 late), Kano 3 (all on time), Jos 1 cancelled. Passengers: 4 per Lagos trip, 2 per Kano trip.
    let seq = 0;
    const trip = async (k: string, daysAgo: number, lateMin: number | null, status: "arrived" | "cancelled", pax: number) => {
      const at = new Date(Date.now() - daysAgo * DAY - 3 * 3_600_000);
      const id = (await db.insert(schema.trips).values({ tenantId: t[k]!, routeId: route[k]!, vehicleId: veh[k]![0]!, code: `AN-${++seq}`, scheduledAt: at, status, departedAt: lateMin == null ? null : new Date(at.getTime() + lateMin * 60_000), arrivedAt: status === "arrived" ? new Date(at.getTime() + 5 * 3_600_000) : null }).returning())[0]!.id;
      for (let s = 1; s <= pax; s++) await db.insert(schema.passengers).values({ tripId: id, seatNo: s, nameEnc: encrypt("Ngozi Test Passenger"), phoneEnc: encrypt("08031234567"), phoneHash: hmac("08031234567"), nokNameEnc: encrypt("Kin"), nokPhoneEnc: encrypt("08039876543") });
      return id;
    };
    for (let d = 0; d < 6; d++) await trip("lagos", d, d < 2 ? 40 : 5, "arrived", 4);
    for (let d = 0; d < 3; d++) await trip("kano", d, 3, "arrived", 2);
    await trip("jos", 1, null, "cancelled", 0);
    // Incidents: Lagos 3 (panic high, breakdown medium, panic high false alarm), Kano 1 (crash high), all in the last 5 days.
    const inc = async (k: string, trigger: "panic" | "breakdown" | "crash", severity: "high" | "medium", status: "closed" | "false_alarm" | "open", daysAgo: number, ackMin: number) => {
      const at = new Date(Date.now() - daysAgo * DAY - 3_600_000);
      return (await db.insert(schema.incidents).values({ tenantId: t[k]!, vehicleId: veh[k]![1]!, trigger, severity, status, createdAt: at, ackAt: new Date(at.getTime() + ackMin * 60_000), ackDeadline: at, description: "Driver Musa called from 08031234567" }).returning())[0]!.id;
    };
    await inc("lagos", "panic", "high", "closed", 1, 2);
    await inc("lagos", "breakdown", "medium", "closed", 2, 6);
    await inc("lagos", "panic", "high", "false_alarm", 3, 4);
    const kanoCrash = await inc("kano", "crash", "high", "open", 0, 1);
    await db.insert(schema.agencyGrants).values({ incidentId: kanoCrash, agencyTenantId: t.agency!, expiresAt: new Date(Date.now() + DAY) });
    // Settlements: Lagos ₦300,000 gross over two days, Kano ₦100,000.
    const day = (n: number) => new Date(Date.now() + 3_600_000 - n * DAY).toISOString().slice(0, 10);
    await db.insert(schema.settlements).values([
      { tenantId: t.lagos!, serviceDate: day(1), fares: 10, onlineGrossKobo: 15_000_000, cashGrossKobo: 5_000_000, feeKobo: 600_000, netPayoutKobo: 14_400_000 },
      { tenantId: t.lagos!, serviceDate: day(2), fares: 5, onlineGrossKobo: 10_000_000, cashGrossKobo: 0, feeKobo: 300_000, netPayoutKobo: 9_700_000 },
      { tenantId: t.kano!, serviceDate: day(1), fares: 4, onlineGrossKobo: 10_000_000, cashGrossKobo: 0, feeKobo: 300_000, netPayoutKobo: 9_700_000 },
    ]);
  });
  afterEach(() => resetProvider());
  afterAll(() => resetProvider());

  const sup = () => viewer(u.super!, [], { isSuperAdmin: true });
  const owner = () => viewer(u.owner!, [mem("owner_admin", t.kano!, "Sabon Gari Motors")]);
  const control = () => viewer(u.control!, [mem("control_operator", t.lagos!, "Ojota Express")]);
  const driver = () => viewer(u.driver!, [mem("driver", t.kano!)]);
  const central = () => viewer(u.central!, [mem("central_operator", t.agency!, "Central", "platform")]);
  const finance = () => viewer(u.finance!, [mem("finance", t.agency!, "Platform finance", "platform")]);
  const agent = () => viewer(u.agent!, [mem("agency_officer", t.agency!, "Police Command", "agency")]);
  const clerk = () => viewer(u.clerk!, [mem("park_clerk", t.kano!, "Sabon Gari Motors")]);
  const ask = async (v: Viewer, q: string, history: Parameters<typeof import("@/lib/ai/copilot").copilotAnswer>[2] = []) => (await import("@/lib/ai/copilot")).copilotAnswer(v, q, history);
  const metrics = async (v: Viewer, spec: Record<string, unknown>) => (await import("@/lib/ai/copilotTools")).runTool(v, "query_metrics", spec);
  /** Replaces the mock's text answers for one test: round 1 (task copilot) and round 2 (task copilot_answer). */
  const stub = async (fn: (task: string, prompt: string) => string) => { const p = (await getProvider()) as AiProvider; p.text = async (r) => ({ output: fn(r.task, r.prompt), model: "stub", costUsd: 0 }); };

  describe("the original complaint", () => {
    it("'which vehicle operator has the highest fleet?' is answered with the operator and the number, not a list of vehicles", async () => {
      const a = await ask(sup(), "Which vehicle operator has the highest fleet?");
      expect(a.result?.tool).toBe("query_metrics");
      expect(a.result?.kind).toBe("metric");
      expect(a.text).toMatch(/^Ojota Express has the largest fleet: 8 vehicles, 53\.3% of the 15 vehicles across all operators\. Next: Sabon Gari Motors \(5\) and Plateau Riders \(2\)\./);
      expect(a.result?.rows.map((r) => r[0])).toEqual(["Ojota Express", "Sabon Gari Motors", "Plateau Riders"]);
      expect(a.result?.columns).toEqual(["Operator", "Vehicles", "Share"]);
      expect(a.links?.[0]?.href).toBe("/console#vehicles-and-trackers");
    });
    it("even when the model picks the vehicle list, the question is computed", async () => {
      await stub((task) => (task === "copilot" ? JSON.stringify({ tool: "list_vehicles", args: {} }) : JSON.stringify({ reply: null })));
      const a = await ask(sup(), "which operator has the most vehicles?");
      expect(a.result?.tool).toBe("query_metrics");
      expect(a.text).toMatch(/^Ojota Express has the largest fleet: 8 vehicles/);
    });
    it("list tools say they are partial ('showing 10 of N')", async () => {
      const r = await (await import("@/lib/ai/copilotTools")).runTool(sup(), "list_vehicles", {});
      expect(r.total).toBe(15);
      expect(r.rows.length).toBe(10);
      expect(r.partial).toBe(true);
      expect(r.summary).toMatch(/Showing 10 of 15\.$/);
    });
  });

  describe("analytical answers (mock provider)", () => {
    it("trips and passengers by route, with the scope stated", async () => {
      const a = await ask(sup(), "Which route carried the most passengers this week?");
      expect(a.text).toMatch(/^lagos – Abuja has the most passengers: 24 passengers, 80% of the 30 passengers in the last 7 days across all operators\./);
    });
    it("on-time rate by operator (rate, worst first), based-on counts shown", async () => {
      const a = await ask(sup(), "Which operator has the worst on-time rate this week?");
      expect(a.result?.spec).toMatchObject({ measure: "on_time_rate", groupBy: "operator", order: "asc" });
      expect(a.text).toMatch(/^Ojota Express has the worst on-time rate: 66\.7% \(from 6 departed trips\) in the last 7 days across all operators\. Overall: 77\.8%\./);
      expect(a.result?.columns).toEqual(["Operator", "On-time departure rate", "Based on"]);
    });
    it("incidents by type, and a trend by day with the busiest day", async () => {
      const a = await ask(sup(), "Incidents by type this week");
      expect(a.text).toMatch(/^Panic button has the most incidents: 2 incidents, 50% of the 4 incidents in the last 7 days across all operators\./);
      const b = await ask(sup(), "Incident trend this week");
      expect(b.result?.rows.length).toBe(7);
      expect(b.result?.bars?.reduce((x, y) => x + y, 0)).toBe(4);
      expect(b.text).toMatch(/^4 incidents in the last 7 days across all operators\. Busiest day: .+ \(1\)\. 3 of 7 days had none\./);
    });
    it("money totals in naira, finance scope", async () => {
      const a = await ask(finance(), "Total net payout this week");
      expect(a.text).toBe("₦338,000 net payout in the last 7 days across all operators.");
      expect(a.result?.rows[0]?.[0]).toBe("₦338,000");
      const b = await ask(finance(), "Which operator had the highest revenue this week?");
      expect(b.text).toMatch(/^Ojota Express has the highest takings: ₦300,000, 75% of the ₦400,000 in the last 7 days across all operators\./);
    });
    it("compare with the previous period", async () => {
      const a = await ask(sup(), "How many passengers this week compared with last week?");
      expect(a.text).toMatch(/^30 passengers in the last 7 days across all operators\. The previous 7 days: 0\.$/);
    });
    it("operator named in the question becomes a filter", async () => {
      const a = await ask(sup(), "How many vehicles does Ojota have?");
      expect(a.text).toBe("8 vehicles for Ojota Express.");
    });
    it("follow-up: 'and the smallest?' reuses the last computation", async () => {
      const first = await ask(sup(), "Which operator has the largest fleet?");
      const a = await ask(sup(), "and the smallest?", [{ role: "user", text: "Which operator has the largest fleet?", at: "" }, first]);
      expect(a.text).toMatch(/^Plateau Riders has the smallest fleet: 2 vehicles/);
    });
    it("chains several computations in one turn and shows each", async () => {
      await stub((task) => task === "copilot"
        ? JSON.stringify({ calls: [{ tool: "query_metrics", args: { entity: "vehicles", measure: "count", filters: { operator: "Ojota" } } }, { tool: "query_metrics", args: { entity: "incidents", measure: "count", period: "week", filters: { operator: "Ojota" } } }] })
        : JSON.stringify({ reply: "Ojota Express runs 8 vehicles and had 3 incidents in the last 7 days." }));
      const a = await ask(sup(), "How big is Ojota's fleet and how many incidents did they have this week?");
      expect(a.text).toBe("Ojota Express runs 8 vehicles and had 3 incidents in the last 7 days.");
      expect(a.result?.rows[0]?.[0]).toBe("8");
      expect(a.more?.[0]?.rows[0]?.[0]).toBe("3");
    });
    it("a model reply with a number not in the results is replaced by the computed answer", async () => {
      await stub((task) => (task === "copilot" ? JSON.stringify({ calls: [{ tool: "query_metrics", args: { entity: "vehicles", groupBy: "operator" } }] }) : JSON.stringify({ reply: "Ojota Express leads with 42 vehicles." })));
      const a = await ask(sup(), "Who has the biggest fleet?");
      expect(a.text).toMatch(/^Ojota Express has the largest fleet: 8 vehicles/);
    });
    it("a model that answers a number from its head without a tool is overridden by the computation", async () => {
      await stub((task) => (task === "copilot" ? JSON.stringify({ reply: "There are about 130 vehicles." }) : JSON.stringify({ reply: null })));
      const a = await ask(sup(), "How many vehicles are there in total?");
      expect(a.result?.tool).toBe("query_metrics");
      expect(a.text).toBe("15 vehicles across all operators.");
    });
    it("asks a clarifying question only when the model says it is truly ambiguous", async () => {
      await stub((task) => (task === "copilot" ? JSON.stringify({ reply: "Do you mean seats sold or vehicles in service?", clarify: true }) : "{}"));
      const a = await ask(sup(), "What's our capacity like?");
      expect(a.text).toBe("Do you mean seats sold or vehicles in service?");
      expect(a.result).toBeUndefined();
    });
    it("a model-written query that does not validate falls back to the local analyst", async () => {
      await stub((task) => (task === "copilot" ? JSON.stringify({ calls: [{ tool: "query_metrics", args: { entity: "buses", groupBy: "colour" } }] }) : JSON.stringify({ reply: null })));
      const a = await ask(sup(), "Which operator has the most vehicles?");
      expect(a.text).toMatch(/^Ojota Express has the largest fleet: 8 vehicles/);
    });
  });

  describe("scope, permissions and privacy", () => {
    it("an operator admin only sees their own operator, and the answer says so", async () => {
      const a = await ask(owner(), "Which operator has the largest fleet?");
      expect(a.result?.rows.map((r) => r[0])).toEqual(["Sabon Gari Motors"]);
      expect(a.text).toBe("Sabon Gari Motors has 5 vehicles. Your account sees only this operator; comparing operators needs platform-wide access (super admin or the central room).");
      const r = await metrics(owner(), { entity: "incidents", measure: "count", period: "week" });
      expect(r.rows[0]?.[0]).toBe("1");
    });
    it("a control operator sees their operator's incidents; agencies only granted ones; central and super admin all", async () => {
      expect((await metrics(control(), { entity: "incidents", period: "week" })).rows[0]?.[0]).toBe("3");
      expect((await metrics(agent(), { entity: "incidents", period: "week" })).rows[0]?.[0]).toBe("1");
      expect((await metrics(central(), { entity: "incidents", period: "week" })).rows[0]?.[0]).toBe("4");
      expect((await metrics(sup(), { entity: "incidents", period: "week" })).rows[0]?.[0]).toBe("4");
    });
    it("money is finance-scoped: an operator admin sees only their own takings; a control operator gets nothing", async () => {
      expect((await metrics(owner(), { entity: "settlements", measure: "gross", period: "week" })).rows[0]?.[0]).toBe("₦100,000");
      await expect(metrics(control(), { entity: "settlements", measure: "gross" })).rejects.toThrow("not_allowed");
      const a = await ask(control(), "Total net payout this month");
      expect(a.refused).toBe(true);
      expect(a.text).toMatch(/can't see/);
    });
    it("drivers, park clerks and agencies cannot read the fleet; drivers get no data tools at all", async () => {
      await expect(metrics(driver(), { entity: "trips" })).rejects.toThrow("not_allowed");
      await expect(metrics(clerk(), { entity: "vehicles" })).rejects.toThrow("not_allowed");
      await expect(metrics(agent(), { entity: "vehicles" })).rejects.toThrow("not_allowed");
      expect((await metrics(clerk(), { entity: "trips", period: "week" })).rows[0]?.[0]).toBe("3");
      const { toolsFor } = await import("@/lib/ai/copilotTools");
      expect(toolsFor(driver()).map((x) => x.name)).not.toContain("query_metrics");
    });
    it("filter values are parameters, never SQL", async () => {
      const r = await metrics(sup(), { entity: "vehicles", filters: { operator: "x'; drop table vehicles; --" } });
      expect(r.kind).toBe("error");
      expect(r.summary).toMatch(/^No operator matching/);
      expect(Number((await db.execute<{ n: number }>(rawSql`select count(*)::int as n from vehicles`))[0]!.n)).toBe(16);
      expect((await metrics(sup(), { entity: "incidents", filters: { type: "drop" } })).kind).toBe("error");
    });
    it("results and answers carry no names, phones or NIN", async () => {
      const outs = [
        await ask(sup(), "Which route carried the most passengers this week?"),
        await ask(sup(), "Incidents by operator this week"),
        await ask(sup(), "Drivers by licence status"),
        await metrics(sup(), { entity: "incidents", groupBy: "vehicle", period: "week" }),
      ];
      const blob = JSON.stringify(outs);
      expect(blob).not.toMatch(/0803\d{7}|Ngozi|Musa|Analyst|Kin\b/);
    });
    it("every tool call is audited as metadata only", async () => {
      const calls = await db.select().from(schema.aiCalls).where(rawSql`${schema.aiCalls.feature} = 'copilot.tool.query_metrics'`);
      expect(calls.length).toBeGreaterThan(5);
      expect(Object.keys(calls[0]!)).not.toContain("prompt");
    });
  });
});

/* ------------------------------------------------------- live (Replicate, optional) ------------------------------------------------------- */

describe.skipIf(!process.env.REPLICATE_API_TOKEN)("live: the real model picks query_metrics for analytical questions", () => {
  const prev = process.env.AI_PROVIDER;
  beforeAll(() => { process.env.AI_PROVIDER = "replicate"; resetProvider(); });
  afterAll(() => { process.env.AI_PROVIDER = prev; resetProvider(); });
  const v = () => viewer("00000000-0000-0000-0000-000000000001", [], { isSuperAdmin: true });
  it.each(["Which vehicle operator has the highest fleet?", "How many incidents by type this month?", "What is the on-time rate by route this week?"])("%s", async (q) => {
    const { copilotAnswer } = await import("@/lib/ai/copilot");
    const a = await copilotAnswer(v(), q);
    expect(a.result?.tool).toBe("query_metrics");
    expect(a.text.length).toBeLessThan(700);
  }, 120_000);
});
