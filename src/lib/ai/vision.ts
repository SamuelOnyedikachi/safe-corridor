import { z } from "zod";
import { and, gte, lte, ne, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { encrypt } from "@/lib/crypto";
import { addDays } from "@/lib/schedules";
import { runAi, extractJson, lagosToday, type AiActor } from "./run";
import { getAiSettings } from "./config";
import { matchNames, type MatchCandidate } from "./match";
import { normPlate } from "./local";
import { ID_TYPES } from "./shared";

/* ---------------- Lenient field parsers: anything odd becomes null instead of failing the whole read ---------------- */

const str = (max = 80) => z.preprocess((v) => (v == null ? null : String(v).replace(/\s+/g, " ").trim() || null), z.string().max(max).nullable()).catch(null);
/** Dates as YYYY-MM-DD; accepts DD/MM/YYYY and DD-MM-YYYY (Nigerian tickets use day first). */
export function toIsoDate(v: unknown): string | null {
  const s = String(v ?? "").trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return valid(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(s);
  if (m) return valid(+m[3]! < 100 ? 2000 + +m[3]! : +m[3]!, +m[2]!, +m[1]!);
  return null;
}
function valid(y: number, mo: number, dd: number) {
  if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || dd < 1 || dd > 31) return null;
  const iso = `${y}-${String(mo).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
  const d = new Date(Date.UTC(y, mo - 1, dd));
  return d.getUTCMonth() === mo - 1 && d.getUTCDate() === dd ? iso : null; // rejects 31/02
}
const date = z.preprocess(toIsoDate, z.string().nullable()).catch(null);
const time = z.preprocess((v) => { const m = /(\d{1,2})[:.](\d{2})\s*(am|pm)?/i.exec(String(v ?? "")); if (!m) return null; let h = +m[1]!; if (m[3]?.toLowerCase() === "pm" && h < 12) h += 12; if (m[3]?.toLowerCase() === "am" && h === 12) h = 0; return h < 24 && +m[2]! < 60 ? `${String(h).padStart(2, "0")}:${m[2]}` : null; }, z.string().nullable()).catch(null);
const money = z.preprocess((v) => { if (v == null || v === "") return null; const n = Number(String(v).replace(/[^\d.]/g, "")); return Number.isFinite(n) && n > 0 && n < 10_000_000 ? Math.round(n) : null; }, z.number().nullable()).catch(null);

export const TicketSchema = z.object({
  operator: str(), originPark: str(), destinationPark: str(), from: str(), to: str(), date, time, plate: str(16), seat: str(8),
  fareNaira: money, ticketNumber: str(40), passengerName: str(80),
});
export type TicketFields = z.infer<typeof TicketSchema>;

export const IdSchema = z.object({
  fullName: str(80),
  idType: z.preprocess((v) => { const s = String(v ?? "").toLowerCase(); return s.includes("voter") ? "voter_card" : s.includes("licen") ? "drivers_licence" : s.includes("passport") ? "passport" : s.includes("nin") || s.includes("national identi") ? "nin_slip" : (ID_TYPES as readonly string[]).includes(s) ? s : "other"; }, z.enum(ID_TYPES)).catch("other"),
  idNumber: str(40),
  nin: z.preprocess((v) => { const d = String(v ?? "").replace(/\D/g, ""); return d.length === 11 ? d : null; }, z.string().nullable()).catch(null),
  dateOfBirth: date,
});
export type IdFields = z.infer<typeof IdSchema>;

export const DocSchema = z.object({
  documentType: z.preprocess((v) => { const s = String(v ?? "").toLowerCase(); return s.includes("insur") ? "insurance" : s.includes("road") ? "roadworthiness" : "other"; }, z.enum(["insurance", "roadworthiness", "other"])).catch("other"),
  expiryDate: date, plate: str(16), issuer: str(80),
});
export type DocFields = z.infer<typeof DocSchema>;

const JSON_RULES = "Answer with one JSON object only, no prose. Use null for anything you cannot read clearly. Never guess digits.";
const PROMPTS = {
  ticket: {
    system: `You read Nigerian inter-city bus and motor-park tickets from photos. ${JSON_RULES}`,
    prompt: (today: string) => `Today is ${today}. Read this ticket and return JSON with keys: operator (transport company), originPark, destinationPark (motor park names as printed), from, to (towns or cities), date (YYYY-MM-DD; tickets usually print day/month/year), time (HH:MM 24h), plate (vehicle plate number), seat, fareNaira (number, no symbols), ticketNumber, passengerName.`,
  },
  id: {
    system: `You read Nigerian identity documents (voter card, driver's licence, international passport, NIN slip or card) from photos, only to pre-fill a boarding form that a clerk checks. ${JSON_RULES}`,
    prompt: () => `Return JSON with keys: fullName (as printed, given names then surname), idType (one of voter_card, drivers_licence, passport, nin_slip, other), idNumber (the document number), nin (the 11-digit National Identification Number only if it is printed on this document, else null), dateOfBirth (YYYY-MM-DD).`,
  },
  doc: {
    system: `You read Nigerian vehicle documents (motor insurance certificate, roadworthiness certificate) from photos. ${JSON_RULES}`,
    prompt: () => `Return JSON with keys: documentType (insurance, roadworthiness or other), expiryDate (YYYY-MM-DD, the date the cover or certificate expires), plate (vehicle registration number), issuer (insurer or issuing authority).`,
  },
} as const;

type Kind = keyof typeof PROMPTS;
const FEATURE = { ticket: "ticketSnap", id: "idSnap", doc: "docExpiry" } as const;
const SCHEMA = { ticket: TicketSchema, id: IdSchema, doc: DocSchema } as const;

/** Sends one photo to the vision model and validates the JSON. The image is never logged; ID photos are kept only if the super admin switched that on. */
export async function readImage<K extends Kind>(kind: K, image: string, actor: AiActor): Promise<{ ok: true; data: z.infer<(typeof SCHEMA)[K]>; model: string } | { ok: false; error: string; code: string }> {
  const p = PROMPTS[kind];
  const today = lagosToday();
  const out = await runAi(FEATURE[kind], actor, image.length, (prov) => prov.vision({ task: kind, system: p.system, prompt: p.prompt(today), image, maxTokens: 400 }));
  if (kind === "id" && (await getAiSettings()).keepIdImages) {
    await db.insert(schema.aiImages).values({ kind: "id", actorUserId: actor.kind === "staff" ? actor.userId ?? null : null, dataEnc: encrypt(image) }).catch(() => null);
  }
  if (!out.ok) return out;
  const parsed = SCHEMA[kind].safeParse(extractJson(out.value) ?? {});
  if (!parsed.success) return { ok: false, code: "invalid_output", error: "Could not read the photo." };
  const data = parsed.data as z.infer<(typeof SCHEMA)[K]>;
  if (kind === "id") {
    const d = data as IdFields;
    if (!d.nin && d.idType === "nin_slip" && d.idNumber && /^\d{11}$/.test(d.idNumber.replace(/\D/g, ""))) d.nin = d.idNumber.replace(/\D/g, "");
  }
  const empty = Object.values(data as Record<string, unknown>).every((v) => v == null || v === "other");
  if (empty) return { ok: false, code: "nothing_read", error: "Nothing could be read." };
  return { ok: true, data, model: out.model };
}

/* ---------------- Ticket snap: candidates for parks, operator and an existing trip ---------------- */

export type TripCandidate = { tripId: string; code: string; operator: string; route: string; scheduledAt: string; status: string; score: number; reasons: string[] };
export type TicketSuggestion = {
  fields: TicketFields; model: string;
  operators: MatchCandidate[]; originParks: MatchCandidate[]; destParks: MatchCandidate[]; trips: TripCandidate[];
};

export async function ticketSuggestion(fields: TicketFields, model: string, actor: AiActor, opts: { tenantIds?: string[] | null } = {}): Promise<TicketSuggestion> {
  const [ops, parks] = await Promise.all([
    matchNames("operator", [fields.operator], actor, { tenantIds: opts.tenantIds ?? null }),
    matchNames("park", [fields.originPark ?? fields.from, fields.destinationPark ?? fields.to], actor),
  ]);
  const operators = ops[0] ?? [], originParks = parks[0] ?? [], destParks = parks[1] ?? [];
  const trips = await matchTrips(fields, operators, originParks, destParks, opts.tenantIds ?? null);
  return { fields, model, operators, originParks, destParks, trips };
}

export async function matchTrips(f: TicketFields, operators: MatchCandidate[], origins: MatchCandidate[], dests: MatchCandidate[], tenantIds: string[] | null): Promise<TripCandidate[]> {
  if (!f.date && !f.plate) return [];
  const day = f.date ?? lagosToday();
  const from = new Date(`${addDays(day, -1)}T00:00:00+01:00`), to = new Date(`${addDays(day, 2)}T00:00:00+01:00`);
  const rows = await db.select({ t: schema.trips, plate: schema.vehicles.plate, op: schema.tenants.name, r: schema.routes })
    .from(schema.trips).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId)).innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId))
    .innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId))
    .where(and(gte(schema.trips.scheduledAt, from), lte(schema.trips.scheduledAt, to), ne(schema.trips.status, "cancelled"))).limit(500);
  const opScore = new Map(operators.map((o) => [o.id, o.score])), oScore = new Map(origins.map((o) => [o.id, o.score])), dScore = new Map(dests.map((o) => [o.id, o.score]));
  const plate = f.plate ? normPlate(f.plate) : "";
  const out: TripCandidate[] = [];
  for (const { t, plate: vp, op, r } of rows) {
    if (tenantIds && !tenantIds.includes(t.tenantId)) continue;
    const reasons: string[] = [];
    let s = 0;
    if (plate && normPlate(vp) === plate) { s += 45; reasons.push("same plate"); }
    const os = opScore.get(t.tenantId); if (os) { s += 20 * (os / 100); reasons.push("operator matches"); }
    const ps = oScore.get(t.parkId ?? r.originParkId ?? ""); if (ps) { s += 15 * (ps / 100); reasons.push("origin park matches"); }
    const ds = dScore.get(t.destParkId ?? r.destParkId ?? ""); if (ds) { s += 10 * (ds / 100); reasons.push("destination matches"); }
    const tday = new Date(t.scheduledAt.getTime() + 3_600_000).toISOString().slice(0, 10);
    if (f.date && tday === f.date) { s += 7; reasons.push("same date"); }
    if (f.time) {
      const hhmm = new Date(t.scheduledAt.getTime() + 3_600_000).toISOString().slice(11, 16);
      const diff = Math.abs((+hhmm.slice(0, 2) * 60 + +hhmm.slice(3)) - (+f.time.slice(0, 2) * 60 + +f.time.slice(3)));
      if (diff <= 90) { s += 3; reasons.push("close departure time"); }
    }
    if (s >= 40) out.push({ tripId: t.id, code: t.code, operator: op, route: `${r.origin} → ${r.destination}`, scheduledAt: t.scheduledAt.toISOString(), status: t.status, score: Math.min(100, Math.round(s)), reasons });
  }
  const live = (s: string) => (s === "departed" || s === "boarding" ? 1 : 0);
  return out.sort((a, b) => b.score - a.score || live(b.status) - live(a.status)).slice(0, 3);
}
