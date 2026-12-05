import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { sql as rawSql, eq, and } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import type { Viewer } from "@/lib/auth";
import { encrypt, hmac, decrypt } from "@/lib/crypto";
import { invalidateSettings } from "@/lib/settings";
import { maskPii, maskNinLast4, hasRawPii } from "@/lib/ai/mask";
import { aiProviderName, aiModels, aiProblems, parseAiSettings, saveAiSettings, getAiSettings, invalidateAiSettings, AI_DEFAULTS } from "@/lib/ai/config";
import { resetProvider } from "@/lib/ai/provider";
import { runAi, extractJson, checkDataUrl } from "@/lib/ai/run";
import { toIsoDate, TicketSchema, IdSchema, readImage, ticketSuggestion } from "@/lib/ai/vision";
import { heuristicIntent, heuristicTriage, nameSimilarity, normName, normPlate, localEmbed, cosine } from "@/lib/ai/local";
import { buildProfile, scoreMovement, predictEta, learnRouteProfiles, runMovementTick } from "@/lib/ai/movement";
import { clusterIncidents, ringAround, refreshHotspots, approveHotspot } from "@/lib/ai/hotspots";
import { robustZ, flagDays, type DayStat } from "@/lib/ai/settlement";
import { estimateCost, textInput, visionInput, embedInput, parseEmbeddings, asrInput, parseTranscript, joinText, predict } from "@/lib/ai/replicate";
import { triageText, createFieldReport, logReportAsIncident, reportsFor } from "@/lib/ai/triage";
import { briefFacts, generateBrief, publishBrief } from "@/lib/ai/brief";
import { assistantAnswer } from "@/lib/ai/assistant";
import { syncEmbeddings, nearest } from "@/lib/ai/embeddings";
import { matchNames } from "@/lib/ai/match";
import { findDuplicates, mergeVehicles, markNotDuplicate } from "@/lib/ai/duplicates";
import { annotateImport } from "@/lib/ai/importMatch";
import { pointAlong, type LngLat } from "@/lib/geo";

const ENV = { ...process.env };
const setProvider = (p: string, extra: Record<string, string> = {}) => { process.env.AI_PROVIDER = p; Object.assign(process.env, extra); resetProvider(); };
afterEach(() => { vi.unstubAllGlobals(); });
afterAll(() => { process.env = ENV; resetProvider(); });

describe("masking (pure)", () => {
  it("masks Nigerian phones, NIN and emails before anything is sent", () => {
    const t = "Call 0803 123 4567 or +2348051234567, NIN 12345678901, mail ada@example.com";
    const m = maskPii(t);
    expect(m).not.toMatch(/0803|2348051234567|12345678901|ada@/);
    expect(m).toContain("[number …8901]");
    expect(m).toContain("[email]");
    expect(hasRawPii(m)).toBe(false);
    expect(hasRawPii(t)).toBe(true);
    expect(maskNinLast4("12345678901")).toBe("•••••••8901");
  });
  it("leaves ordinary text and short numbers alone", () => {
    expect(maskPii("Seat 7, fare 45000, trip SC-DEMO-1234")).toBe("Seat 7, fare 45000, trip SC-DEMO-1234");
  });
});

describe("config (pure)", () => {
  it("is off by default and when replicate has no token", () => {
    expect(aiProviderName({})).toBe("off");
    expect(aiProviderName({ AI_PROVIDER: "replicate" })).toBe("off");
    expect(aiProviderName({ AI_PROVIDER: "replicate", REPLICATE_API_TOKEN: "r8_x" })).toBe("replicate");
    expect(aiProviderName({ AI_PROVIDER: "mock" })).toBe("mock");
    expect(aiProblems({ AI_PROVIDER: "replicate" })[0]).toMatch(/REPLICATE_API_TOKEN/);
  });
  it("validates model ids and keeps defaults for junk", () => {
    const m = aiModels({ AI_TEXT_MODEL: "meta/meta-llama-3-8b-instruct", AI_VISION_MODEL: "not a model; rm -rf", AI_ASR_MODEL: "openai/whisper:8099696689d249cf8b122d833c36ac3f75505c666a395ca40ef26f68e7d3d16e" });
    expect(m.text).toBe("meta/meta-llama-3-8b-instruct");
    expect(m.vision).toBe("qwen/qwen3-7-plus");
    expect(m.asr).toContain(":8099");
  });
  it("clamps settings and defaults features on, ID images off", () => {
    const s = parseAiSettings({ perUserPerHour: 99999, anomalyZ: "x", features: { triage: false } });
    expect(s.perUserPerHour).toBe(AI_DEFAULTS.perUserPerHour); // out of range falls back to the default
    expect(s.anomalyZ).toBe(AI_DEFAULTS.anomalyZ);
    expect(s.features.triage).toBe(false);
    expect(s.features.ticketSnap).toBe(true);
    expect(s.keepIdImages).toBe(false);
  });
});

describe("parsing model output (pure)", () => {
  it("extracts JSON from fenced or chatty answers", () => {
    expect(extractJson('Sure! ```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Here: {"trigger":"security","x":{"y":2}} done')).toEqual({ trigger: "security", x: { y: 2 } });
    expect(extractJson("no json")).toBeNull();
  });
  it("reads day-first ticket dates and is lenient with junk fields", () => {
    expect(toIsoDate("03/12/2026")).toBe("2026-12-03");
    expect(toIsoDate("3-12-26")).toBe("2026-12-03");
    expect(toIsoDate("2026-12-03")).toBe("2026-12-03");
    expect(toIsoDate("31/02/2026")).toBeNull();
    const t = TicketSchema.parse({ operator: "  GUO  Transport ", date: "03.12.2026", time: "6:30 pm", fareNaira: "₦45,000", seat: { bad: true }, plate: 12 });
    expect(t).toMatchObject({ operator: "GUO Transport", date: "2026-12-03", time: "18:30", fareNaira: 45000, seat: null, plate: "12" });
    expect(IdSchema.parse({ idType: "Permanent Voter's Card", nin: "1234 5678 901" })).toMatchObject({ idType: "voter_card", nin: "12345678901" });
  });
  it("checks data URLs by type and size", () => {
    expect(checkDataUrl("data:image/jpeg;base64,AAAA", "image", 1000).ok).toBe(true);
    expect(checkDataUrl("data:text/html;base64,AAAA", "image", 1000).ok).toBe(false);
    expect(checkDataUrl("data:audio/webm;codecs=opus;base64,AAAA", "audio", 1000).ok).toBe(true);
    expect(checkDataUrl("data:image/png;base64," + "A".repeat(5000), "image", 1000).ok).toBe(false);
    expect(checkDataUrl("https://evil.example/x.png", "image", 1000).ok).toBe(false);
  });
});

describe("local heuristics (pure)", () => {
  it("triages English and Pidgin reports", () => {
    expect(heuristicTriage("Armed men are robbing cars ahead")).toMatchObject({ trigger: "security", severity: "high" });
    expect(heuristicTriage("Motor don spoil, engine no gree start")).toMatchObject({ trigger: "breakdown", severity: "medium" });
    expect(heuristicTriage("We are fine").trigger).toBe("other");
  });
  it("detects language and intent in five languages", () => {
    expect(heuristicIntent("Where is my bus?")).toEqual({ intent: "where", lang: "en" });
    expect(heuristicIntent("Motor don reach where?")).toEqual({ intent: "where", lang: "pcm" });
    expect(heuristicIntent("Ina motata take?")).toEqual({ intent: "where", lang: "ha" });
    expect(heuristicIntent("Níbo ni ọkọ̀ mi wà?")).toEqual({ intent: "where", lang: "yo" });
    expect(heuristicIntent("Ebee ka ụgbọ m nọ?")).toEqual({ intent: "where", lang: "ig" });
    expect(heuristicIntent("The driver is driving dangerously, help").intent).toBe("report");
  });
  it("matches spelling variants of park and operator names", () => {
    expect(normName("G.U.O. Transport Co. Ltd")).toBe("guo");
    expect(nameSimilarity("Garison Park Port Harcourt", "Garrison Motor Park, Port Harcourt")).toBeGreaterThan(0.5);
    expect(nameSimilarity("Garden City Motor", "Garden City Motors")).toBeGreaterThan(0.85);
    expect(nameSimilarity("Utako", "Garrison")).toBeLessThan(0.3);
    expect(normPlate("demo 102-sc")).toBe("DEMO102SC");
    expect(cosine(localEmbed("Utako Motor Park"), localEmbed("Utako Park Abuja"))).toBeGreaterThan(cosine(localEmbed("Utako Motor Park"), localEmbed("Garrison Park")));
  });
});

describe("statistics (pure)", () => {
  const samples = Array.from({ length: 400 }, (_, i) => ({ progress: (i % 100) / 100, speed: i % 100 < 5 && i % 2 === 0 ? 0 : 65 + (i % 7) }));
  const profile = buildProfile(samples);
  const s = { anomalyZ: 3, anomalyMinTrips: 3, anomalyStopMin: 12 };
  it("learns per-stretch speed and stop share", () => {
    expect(profile).toHaveLength(20);
    expect(profile[0]!.stopShare).toBeGreaterThan(0.3);
    expect(profile[10]!.stopShare).toBe(0);
    expect(profile[10]!.medianKph).toBeGreaterThan(60);
  });
  it("flags a slow vehicle and an unexpected stop, not a normal one or a stop at the park", () => {
    const p = { trips: 10, profile };
    expect(scoreMovement({ progress: 0.62, recentSpeeds: [24, 25, 26, 27], stoppedMin: null, near: "Okene" }, p, s)?.kind).toBe("slow");
    expect(scoreMovement({ progress: 0.62, recentSpeeds: [66, 68, 70], stoppedMin: null, near: "Okene" }, p, s)).toBeNull();
    expect(scoreMovement({ progress: 0.5, recentSpeeds: [], stoppedMin: 20, near: "Auchi" }, p, s)?.kind).toBe("stop");
    expect(scoreMovement({ progress: 0.02, recentSpeeds: [], stoppedMin: 20, near: "Garrison" }, p, s)).toBeNull();
    expect(scoreMovement({ progress: 0.62, recentSpeeds: [24, 25, 26], stoppedMin: null, near: "x" }, { trips: 2, profile }, s)).toBeNull();
  });
  it("predicts arrival from past durations and current pace", () => {
    const now = new Date("2026-12-03T12:00:00Z");
    const e = predictEta({ departedAt: new Date("2026-12-03T07:00:00Z"), progress: 0.5, expectedMinutes: 600 }, [600, 620, 580, 610, 640], now)!;
    const mins = (Date.parse(e.at) - now.getTime()) / 60_000;
    expect(mins).toBeGreaterThan(280);
    expect(mins).toBeLessThan(320);
    expect(Date.parse(e.from)).toBeLessThan(Date.parse(e.at));
    expect(e.basis).toBe("5 past trips");
  });
  it("clusters incidents and builds a polygon around the cluster", () => {
    const at = (lat: number, lon: number, h: number) => ({ lat, lon, at: new Date(Date.UTC(2026, 10, 1, h - 1)), trigger: "security" });
    const pts = [at(7.3, 6.25, 22), at(7.32, 6.26, 23), at(7.28, 6.24, 21), at(9, 7.5, 12)];
    const c = clusterIncidents(pts, 10, 3);
    expect(c).toHaveLength(1);
    expect(c[0]!.pts).toHaveLength(3);
    expect(c[0]!.nightShare).toBe(1);
    expect(ringAround(c[0]!.center, c[0]!.radiusKm)).toHaveLength(12);
  });
  it("flags an unusual cash day with a robust z-score", () => {
    expect(robustZ(100, [100, 101, 99])).toBeNull();
    const days: DayStat[] = Array.from({ length: 20 }, (_, i) => ({ parkId: "P", park: "Park", tenantIds: ["T"], day: new Date(Date.now() - (20 - i) * 86_400_000).toISOString().slice(0, 10), cashKobo: i === 19 ? 900_000 : 45_000_000 + (i % 3) * 4_500_000, cashFares: 10, paidCancels: 0 }));
    const f = flagDays(days, 3);
    expect(f).toHaveLength(1);
    expect(f[0]!.metric).toMatch(/low/);
  });
});

describe("Replicate client (stubbed HTTP)", () => {
  it("builds inputs for the default models", () => {
    expect(visionInput("qwen/qwen3-7-plus", "sys", "p", "data:image/jpeg;base64,AA", 100)).toMatchObject({ prompt: "p", system_prompt: "sys", image: ["data:image/jpeg;base64,AA"], max_tokens: 100 });
    expect(textInput("openai/gpt-oss-120b", "sys", "p", 10, 0)).toMatchObject({ prompt: "sys\n\np" });
    expect(embedInput("ibm-granite/granite-embedding-278m-multilingual", ["a"])).toEqual({ texts: ["a"] });
    expect(parseEmbeddings("x", [[1, 2], [3, 4]])).toEqual([[1, 2], [3, 4]]);
    expect(asrInput("openai/whisper", "data:audio/webm;base64,AA")).toMatchObject({ audio: "data:audio/webm;base64,AA", language: "auto" });
    expect(asrInput("openai/gpt-4o-mini-transcribe", "data:audio/webm;base64,AA")).toMatchObject({ audio_file: "data:audio/webm;base64,AA" });
    expect(parseTranscript({ transcription: " hello " })).toBe("hello");
    expect(joinText(["{\"a\"", ":1}"])).toBe('{"a":1}');
    expect(estimateCost("qwen/qwen3-7-plus", { token_input_count: 1_000_000, token_output_count: 0 })).toBeCloseTo(0.276);
    expect(estimateCost("unknown/model", {})).toBeNull();
  });
  it("uses the models endpoint with Prefer: wait, polls while running, and falls back to a version for community models", async () => {
    setProvider("replicate", { REPLICATE_API_TOKEN: "r8_test" });
    const calls: { url: string; method: string; prefer?: string; body?: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, method: init.method ?? "GET", prefer: (init.headers as Record<string, string>)?.Prefer, body: init.body as string | undefined });
      const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });
      if (url.endsWith("/models/qwen/qwen3-7-plus/predictions")) return json({ id: "p1", status: "processing", urls: { get: "https://api.replicate.com/v1/predictions/p1" } }, 201);
      if (url.endsWith("/predictions/p1")) return json({ id: "p1", status: "succeeded", output: ["ok"], metrics: { token_input_count: 10, token_output_count: 2 } });
      if (url.endsWith("/models/openai/whisper/predictions")) return json({ detail: "not official" }, 404);
      if (url.endsWith("/models/openai/whisper")) return json({ latest_version: { id: "abc123" } });
      if (url.endsWith("/v1/predictions")) return json({ id: "p2", status: "succeeded", output: { transcription: "hi" } }, 201);
      return json({}, 500);
    }));
    expect((await predict("qwen/qwen3-7-plus", { prompt: "x" })).output).toEqual(["ok"]);
    expect(calls[0]!.prefer).toBe("wait=60");
    expect(calls[0]!.method).toBe("POST");
    expect(calls[1]!.url).toContain("/predictions/p1");
    const w = await predict("openai/whisper", { audio: "x" });
    expect(w.output).toEqual({ transcription: "hi" });
    expect(JSON.parse(calls.at(-1)!.body!)).toMatchObject({ version: "abc123" });
  });
});

/* ------------------------------------------------------------------ DB flows with the mock provider ------------------------------------------------------------------ */

describe("AI flows (DB, mock provider)", () => {
  let lines = "", shuttle = "", agency = "", parkA = "", parkB = "", routeId = "", vehA = "", tripLive = "", staffId = "", driverId = "";
  const path: LngLat[] = [[7.0, 4.8], [6.5, 7.0], [6.2, 7.55], [6.73, 7.8], [7.43, 9.07]];
  const staff = (): Viewer => ({ user: { id: staffId, accountType: "staff" }, isSuperAdmin: true, memberships: [] } as unknown as Viewer);
  const actor = { userId: null as string | null, key: "u:test", kind: "staff" as const };
  const PHONE = "2348030001234";

  beforeAll(async () => {
    // Hold the clock at 13:00 WAT so ticket-snap fixtures stay on the same calendar day (a 6h-old trip would otherwise fall on yesterday between 00:00 and 06:00 WAT).
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-05T12:00:00.000Z"));
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    await db.execute(rawSql`truncate tenants, users, audit_log, outbox, otp_codes, platform_settings, ai_calls, ai_embeddings, hotspot_suggestions, duplicate_decisions, ai_images restart identity cascade`);
    invalidateSettings(); invalidateAiSettings();
    setProvider("mock");
    lines = (await db.insert(schema.tenants).values({ name: "Garden City Motors", slug: "ai-lines", type: "company" }).returning())[0]!.id;
    shuttle = (await db.insert(schema.tenants).values({ name: "Eastern Shuttle", slug: "ai-shuttle", type: "company" }).returning())[0]!.id;
    agency = (await db.insert(schema.tenants).values({ name: "Police", slug: "ai-police", type: "agency" }).returning())[0]!.id;
    staffId = (await db.insert(schema.users).values({ username: "aistaff", displayName: "AI Staff", passwordHash: "x", isSuperAdmin: true }).returning())[0]!.id;
    actor.userId = staffId;
    driverId = (await db.insert(schema.users).values({ username: "aidriver", displayName: "AI Driver", passwordHash: "x" }).returning())[0]!.id;
    parkA = (await db.insert(schema.parks).values({ tenantId: lines, name: "Garrison Motor Park, Port Harcourt", lat: 4.8, lon: 7.0, state: "Rivers" }).returning())[0]!.id;
    parkB = (await db.insert(schema.parks).values({ tenantId: lines, name: "Utako Motor Park, Abuja", lat: 9.07, lon: 7.43, state: "FCT" }).returning())[0]!.id;
    routeId = (await db.insert(schema.routes).values({ tenantId: lines, name: "G–U", origin: "Garrison", destination: "Utako", originParkId: parkA, destParkId: parkB, path, expectedMinutes: 600 }).returning())[0]!.id;
    vehA = (await db.insert(schema.vehicles).values({ tenantId: lines, plate: "RSH-517-XA", seats: 14 }).returning())[0]!.id;
    await db.insert(schema.vehicles).values({ tenantId: lines, plate: "RSH 517 XA", seats: 14 });
    // History for the route profile: 4 arrived trips at ~68 km/h.
    for (let k = 0; k < 4; k++) {
      const dep = new Date(Date.now() - (k + 1) * 86_400_000);
      const [t] = await db.insert(schema.trips).values({ tenantId: lines, routeId, vehicleId: vehA, code: `AI-H${k}`, scheduledAt: dep, departedAt: dep, arrivedAt: new Date(dep.getTime() + 600 * 60_000), status: "arrived", parkId: parkA }).returning();
      await db.insert(schema.positions).values(Array.from({ length: 41 }, (_, i) => { const p = pointAlong(path, i / 40); return { vehicleId: vehA, tripId: t!.id, at: new Date(dep.getTime() + i * 15 * 60_000), lat: p[1], lon: p[0], speedKph: 64 + (i % 9), source: "phone" }; }));
    }
    const p = pointAlong(path, 0.62);
    const dep = new Date(Date.now() - 6 * 3_600_000);
    tripLive = (await db.insert(schema.trips).values({ tenantId: lines, routeId, vehicleId: vehA, driverUserId: driverId, code: "AI-LIVE", scheduledAt: dep, departedAt: dep, status: "departed", progress: 0.62, lastLat: p[1], lastLon: p[0], lastSpeedKph: 25, lastFixAt: new Date(), parkId: parkA, destParkId: parkB }).returning())[0]!.id;
    await db.insert(schema.positions).values([0, 1, 2, 3].map((i) => ({ vehicleId: vehA, tripId: tripLive, at: new Date(Date.now() - (10 - i * 3) * 60_000), lat: p[1], lon: p[0], speedKph: 24 + i, source: "phone" })));
    for (const [seat, name, phone] of [[1, "Ada Okafor", PHONE], [2, "Other Rider", "2348030009999"], [3, "Ada Okafor", PHONE]] as const) {
      await db.insert(schema.passengers).values({ tripId: tripLive, seatNo: seat, nameEnc: encrypt(name), phoneEnc: encrypt(phone), phoneHash: hmac(phone, "phone"), nokNameEnc: encrypt("Kin"), nokPhoneEnc: encrypt("2348030008888"), ninEnc: encrypt("12345678901"), ninHash: seat === 1 ? hmac("12345678901", "nin") : null });
    }
  });

  afterAll(() => { vi.useRealTimers(); });

  it("is a no-op when AI is off, and respects feature switches and the per-user rate limit", async () => {
    setProvider("off");
    const off = await runAi("triage", actor, 1, async (p) => p.text({ task: "triage", system: "", prompt: "" }));
    expect(off).toMatchObject({ ok: false, code: "off" });
    setProvider("mock");
    await saveAiSettings({ ...(await getAiSettings()), features: { ...(await getAiSettings()).features, triage: false } }, staffId);
    expect(await runAi("triage", actor, 1, async (p) => p.text({ task: "triage", system: "", prompt: "" }))).toMatchObject({ ok: false, code: "disabled" });
    await saveAiSettings({ ...AI_DEFAULTS, perUserPerHour: 2 }, staffId);
    const a2 = { ...actor, key: "u:ratelimit" };
    const go = () => runAi("triage", a2, 1, async (p) => p.text({ task: "triage", system: "", prompt: "<input>gun</input>" }));
    expect((await go()).ok).toBe(true);
    expect((await go()).ok).toBe(true);
    expect(await go()).toMatchObject({ ok: false, code: "rate_limited" });
    await saveAiSettings(AI_DEFAULTS, staffId);
    const rows = await db.select().from(schema.aiCalls).where(eq(schema.aiCalls.feature, "triage"));
    expect(rows.some((r) => r.error === "rate_limited")).toBe(true);
    expect(rows.every((r) => r.model === null || r.model.startsWith("mock:"))).toBe(true);
  });

  it("never sends raw phone numbers or NIN to the provider (captured at the HTTP layer)", async () => {
    setProvider("replicate", { REPLICATE_API_TOKEN: "r8_test" });
    const bodies: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      if (init.body) bodies.push(String(init.body));
      return new Response(JSON.stringify({ id: "x", status: "succeeded", output: ['{"trigger":"security","severity":"high","summary":"Armed men stopped the bus.","confidence":0.9}'] }), { status: 201 });
    }));
    const t = await triageText("Armed men stopped us. Call me on 08031234567, my NIN is 12345678901", { ...actor, key: "u:pii" });
    expect(t).toMatchObject({ trigger: "security", severity: "high", ai: true });
    expect(bodies.length).toBeGreaterThan(0);
    for (const b of bodies) { expect(b).not.toContain("08031234567"); expect(b).not.toContain("12345678901"); expect(b).toContain("8901"); }
    vi.unstubAllGlobals();
    setProvider("mock");
  });

  it("ticket snap: reads, validates and matches park, operator and the trip by plate", async () => {
    const r = await readImage("ticket", "data:image/jpeg;base64,AAAA", { ...actor, key: "u:ticket" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const s = await ticketSuggestion(r.data, r.model, actor);
    expect(s.originParks[0]!.id).toBe(parkA);
    expect(s.operators[0]!.id).toBe(lines);
    expect(s.trips[0]).toMatchObject({ code: "AI-LIVE" });
    expect(s.trips[0]!.reasons).toContain("same plate");
    const audit = await db.select().from(schema.aiCalls).where(eq(schema.aiCalls.feature, "ticketSnap"));
    expect(audit.length).toBeGreaterThan(0);
  });

  it("ID snap stores nothing by default and an encrypted copy only when switched on", async () => {
    await readImage("id", "data:image/jpeg;base64,BBBB", { ...actor, key: "u:id" });
    expect(await db.select().from(schema.aiImages)).toHaveLength(0);
    await saveAiSettings({ ...AI_DEFAULTS, keepIdImages: true }, staffId);
    await readImage("id", "data:image/jpeg;base64,CCCC", { ...actor, key: "u:id" });
    const rows = await db.select().from(schema.aiImages);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.dataEnc).not.toContain("CCCC");
    expect(decrypt(rows[0]!.dataEnc)).toBe("data:image/jpeg;base64,CCCC");
    await saveAiSettings(AI_DEFAULTS, staffId);
  });

  it("field reports are suggestions until staff log them with their own type and severity", async () => {
    const { id, triage } = await createFieldReport({ source: "driver", via: "voice", text: "Gunmen blocking the road after Okene", tripId: tripLive, reporterUserId: driverId }, actor);
    expect(triage.trigger).toBe("security");
    expect(await db.select().from(schema.incidents).where(eq(schema.incidents.tripId, tripLive))).toHaveLength(0);
    expect((await reportsFor(staff())).map((r) => r.id)).toContain(id);
    const out = await logReportAsIncident(staff(), id, "security", "medium");
    expect(out.ok).toBeTruthy();
    const [inc] = await db.select().from(schema.incidents).where(eq(schema.incidents.tripId, tripLive));
    expect(inc!.severity).toBe("medium");
    const ev = await db.select().from(schema.incidentEvents).where(eq(schema.incidentEvents.incidentId, inc!.id));
    expect(ev.map((e) => e.type)).toContain("ai_triage");
    const [row] = await db.select().from(schema.fieldReports).where(eq(schema.fieldReports.id, id));
    expect(row!.status).toBe("logged");
    expect(row!.textEnc).not.toContain("Gunmen");
  });

  it("agency brief uses only agency-visible facts and is published into the timeline by a person", async () => {
    const [inc] = await db.select().from(schema.incidents).where(eq(schema.incidents.tripId, tripLive));
    await db.insert(schema.agencyGrants).values({ incidentId: inc!.id, agencyTenantId: agency, kind: "police", source: "handoff", expiresAt: new Date(Date.now() + 86_400_000) } as never);
    const f = await briefFacts(inc!.id);
    const json = JSON.stringify(f);
    expect(json).not.toMatch(/Ada|Okafor|2348030001234|12345678901|Kin/);
    expect(f!.passengers).toBe(3);
    const g = await generateBrief(inc!.id, actor);
    expect(g.ok).toBe(true);
    const pub = await publishBrief(staff(), inc!.id, "Edited brief: armed men near Okene, 3 on board. Call 0803 123 4567.");
    expect(pub.ok).toBeTruthy();
    const ev = await db.select().from(schema.incidentEvents).where(and(eq(schema.incidentEvents.incidentId, inc!.id), eq(schema.incidentEvents.type, "ai_brief")));
    expect(ev).toHaveLength(1);
    expect(ev[0]!.note).not.toContain("0803 123 4567");
  });

  it("assistant answers 'where is my bus' from the passenger's own trip only, in their language", async () => {
    const a = await assistantAnswer("Motor don reach where?", hmac(PHONE, "phone"), { ...actor, key: "p:test", kind: "passenger" });
    expect(a.intent).toBe("where");
    expect(a.lang).toBe("pcm");
    expect(a.reply).toContain("AI-LIVE");
    expect(a.reply).not.toMatch(/Other Rider|Ada|\d+\.\d{4}/);
    const none = await assistantAnswer("Ina motata take?", hmac("2348039999999", "phone"), { ...actor, key: "p:none", kind: "passenger" });
    expect(none.lang).toBe("ha");
    expect(none.reply).not.toContain("AI-LIVE");
    const rep = await assistantAnswer("Robbers are attacking the bus", hmac(PHONE, "phone"), { ...actor, key: "p:rep", kind: "passenger" });
    expect(rep.offerReport).toBe(true);
    expect(rep.reply).toMatch(/112/);
  });

  it("embeddings: sync, change detection and nearest search without pgvector", async () => {
    const r1 = await syncEmbeddings();
    expect(r1.written).toBeGreaterThanOrEqual(4);
    const r2 = await syncEmbeddings();
    expect(r2.written).toBe(0);
    const [m] = await matchNames("park", ["Utako Park Abuja"], actor);
    expect(m![0]!.id).toBe(parkB);
    expect(m![0]!.semantic).not.toBeNull();
    const n = await nearest("operator", localEmbed("Garden City Motor, road transport operator"), "mock:ibm-granite/granite-embedding-278m-multilingual");
    expect(n[0]!.id).toBe(lines);
  });

  it("route profile, unusual-movement advisory and ETA", async () => {
    expect(await learnRouteProfiles()).toBeGreaterThanOrEqual(1);
    const r = await runMovementTick();
    expect(r.opened).toBe(1);
    const [adv] = await db.select().from(schema.movementAdvisories).where(eq(schema.movementAdvisories.tripId, tripLive));
    expect(adv!.kind).toBe("slow");
    expect(adv!.explanation).toMatch(/km\/h/);
    expect(await db.select().from(schema.incidents).where(and(eq(schema.incidents.tripId, tripLive), eq(schema.incidents.trigger, "long_stop")))).toHaveLength(0);
  });

  it("hotspots: night cluster outside corridors becomes a suggestion; approving creates a corridor", async () => {
    const at = pointAlong(path, 0.4);
    for (let i = 0; i < 3; i++) {
      const when = new Date(Date.now() - (5 + i) * 86_400_000); when.setUTCHours(21, 0, 0, 0);
      await db.insert(schema.incidents).values({ tenantId: lines, vehicleId: vehA, trigger: "security", severity: "high", status: "closed", ackDeadline: when, lat: at[1] + i * 0.01, lon: at[0], createdAt: when });
    }
    expect(await refreshHotspots()).toBe(1);
    const [h] = await db.select().from(schema.hotspotSuggestions);
    expect(h!.activeFromHour).toBe(19);
    const out = await approveHotspot(staff(), h!.id);
    expect(out.ok).toBeTruthy();
    expect(await db.select().from(schema.riskCorridors)).toHaveLength(1);
    expect(await refreshHotspots()).toBe(0);
  });

  it("duplicates: finds plates and double entries; merges only on request and remembers decisions", async () => {
    const d = await findDuplicates(staff());
    expect(d.vehicle).toHaveLength(1);
    expect(d.passenger.some((p) => p.context === "same trip" && p.score >= 95)).toBe(true);
    expect(d.passenger.every((p) => !/Okafor/.test(p.a + p.b))).toBe(true);
    const pair = d.vehicle[0]!;
    const keep = (await db.select().from(schema.vehicles).where(eq(schema.vehicles.plate, "RSH-517-XA")))[0]!.id;
    const drop = pair.aId === keep ? pair.bId : pair.aId;
    expect((await mergeVehicles(staff(), keep, drop)).ok).toBeTruthy();
    expect((await db.select().from(schema.vehicles).where(eq(schema.vehicles.id, drop)))[0]!.active).toBe(false);
    expect((await findDuplicates(staff())).vehicle).toHaveLength(0);
    const p = (await findDuplicates(staff())).passenger[0]!;
    expect((await markNotDuplicate(staff(), "passenger", p.aId, p.bId)).ok).toBeTruthy();
  });

  it("CSV import gets 'did you mean' hints for unknown parks", async () => {
    const res = await annotateImport("routes", { dryRun: true, kind: "routes", created: 0, updated: 0, skipped: 0, errors: 1, preview: [{ row: 2, action: "error", key: "x", message: "Park not found: Garison Park" }] }, actor, null);
    expect(res.preview[0]!.message).toMatch(/Did you mean "Garrison Motor Park, Port Harcourt/);
  });
});

describe("plate slips (pure)", () => {
  it("flags look-alike characters and swaps, not sequential fleet plates", async () => {
    const { plateSlip } = await import("@/lib/ai/duplicates");
    expect(plateSlip("ABC123XY", "ABC12EXY")).toBe(false);
    expect(plateSlip("ABC1O3XY", "ABC103XY")).toBe(true);
    expect(plateSlip("ABC123XY", "ABC213XY")).toBe(true);
    expect(plateSlip("DEMO101SC", "DEMO102SC")).toBe(false);
  });
});
