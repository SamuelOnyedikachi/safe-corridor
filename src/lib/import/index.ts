import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { hashPassword, tempPassword } from "@/lib/auth";
import { encrypt, hmac } from "@/lib/crypto";
import { audit } from "@/lib/audit";
import { normalizeNgPhone, toE164Ng } from "@/lib/phone";
import { checkLoginIds } from "@/lib/loginIdent";
import { parseZone, normalizeState } from "@/lib/zones";
import { parkFromInput, parkKey, inNigeria } from "@/lib/parks";
import { nairaToKobo, parseFareNaira } from "@/lib/money";
import { route as routeGeometry } from "@/lib/map/company";
import type { LngLat } from "@/lib/geo";
import { normDays, validTime, validDate } from "@/lib/schedules";
import { ROLES_FOR_TYPE, OWNER_ASSIGNABLE, canAssignRole, type TenantType } from "@/lib/permissions";
import { get, toCsv } from "./parse";
export { parseTabular, parseCsv, toCsv, canonicalHeader, get } from "./parse";

import { IMPORT_KINDS, type ImportKind, TEMPLATES as KIND_TEMPLATES } from "./kinds";
export { IMPORT_KINDS, type ImportKind, KIND_LABEL } from "./kinds";
export const TEMPLATES = KIND_TEMPLATES;

const SAMPLES: Record<ImportKind, string[][]> = {
  parks: [["Utako Motor Park", "FCT", "", "", "NC", "9.0579", "7.4951", "RTEAN", "active", "", "", "", "", "", "", "", ""]],
  operators: [["Example Lines", "RC-000000", "FRSC-EX-000", "08030000000", "ops@example.ng", "active"]],
  staff: [["Adaeze Okonkwo", "adaeze.okonkwo", "08030000000", "Example Lines", "park_clerk"]],
  vehicles: [["Example Lines", "ABC-123-XY", "Toyota Hiace", "18", "White", "2022", "", "", "2026-12-31", "2026-12-31", "active"]],
  drivers: [["Example Lines", "Emeka", "Okafor", "08030000000", "FRN-100000", "", "O+", "", "", "", "active"]],
  routes: [["Example Lines", "Garrison Park", "Utako Motor Park", "680", "480", "45000", "active"]],
  route_stops: [["Example Lines", "Garrison Park", "Utako Motor Park", "Old Market Park (Lokoja)", "1", "", "", "", "For passengers to eat"]],
  passengers: [["SC-0000", "1", "Chidi Example", "08030000001", "", "Ngozi Example", "08030000002", "sister", "adult", "45000", "cash", "yes"]],
  schedules: [["Example Lines", "Garrison Park", "Utako Motor Park", "ABC-123-XY", "06:30", "1234567", "2026-12-01", "", "45000"]],
};

export function templateCsv(kind: ImportKind) {
  const t = TEMPLATES[kind];
  return toCsv(t.headers, SAMPLES[kind]);
}

export type { ImportPreviewRow, ImportResult } from "./kinds";
import type { ImportPreviewRow, ImportResult } from "./kinds";

export interface ImportContext {
  actorUserId: string | null;
  /** null = platform (super admin / seed). Otherwise the operator ids the actor may write to. */
  tenantIds: string[] | null;
  defaultTenantId?: string | null;
  dryRun: boolean;
  /** When routes have no operator column, seed may apply them to every operator. */
  applyRoutesToAllOperators?: boolean;
  ip?: string | null;
}

function blank(s: string | undefined) { return !s || !s.trim(); }
function slugify(name: string) {
  return name.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "operator";
}
function ymd(s: string) { return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ""; }
function intOrNull(s: string, min?: number, max?: number) {
  if (blank(s)) return null;
  const n = Number(s);
  if (!Number.isInteger(n)) return null;
  if (min != null && n < min) return null;
  if (max != null && n > max) return null;
  return n;
}
function statusActive(s: string, fallback = true) {
  const v = s.trim().toLowerCase();
  if (!v) return fallback;
  if (["inactive", "retired", "closed", "false", "0", "decommissioned", "suspended"].includes(v)) return false;
  return true;
}
function fleetStatus(s: string): "active" | "maintenance" | "decommissioned" {
  const v = s.trim().toLowerCase();
  if (v === "maintenance") return "maintenance";
  if (["decommissioned", "retired", "inactive"].includes(v)) return "decommissioned";
  return "active";
}

async function findOperator(name: string, ctx: ImportContext) {
  const n = name.trim();
  if (!n && ctx.defaultTenantId) {
    const [t] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, ctx.defaultTenantId));
    return t ?? null;
  }
  if (!n) return null;
  const all = await db.select().from(schema.tenants).where(sql`${schema.tenants.type} in ('company','park','fleet')`);
  const hit = all.find((t) => t.name.toLowerCase() === n.toLowerCase() || t.slug === slugify(n));
  if (!hit) return null;
  if (ctx.tenantIds && !ctx.tenantIds.includes(hit.id)) return null;
  return hit;
}

export async function runImport(kind: ImportKind, rows: Record<string, string>[], ctx: ImportContext): Promise<ImportResult> {
  const preview: ImportPreviewRow[] = [];
  const temps: { label: string; username: string; password: string }[] = [];
  let created = 0, updated = 0, skipped = 0, errors = 0;
  const note = (row: number, action: ImportPreviewRow["action"], key: string, message?: string) => {
    preview.push({ row, action, key, message });
    if (action === "create") created++;
    else if (action === "update") updated++;
    else if (action === "skip") skipped++;
    else errors++;
  };

  if (kind === "parks") await importParks(rows, ctx, note);
  else if (kind === "operators") await importOperators(rows, ctx, note);
  else if (kind === "staff") await importStaff(rows, ctx, note, temps);
  else if (kind === "vehicles") await importVehicles(rows, ctx, note);
  else if (kind === "drivers") await importDrivers(rows, ctx, note, temps);
  else if (kind === "routes") await importRoutes(rows, ctx, note);
  else if (kind === "route_stops") await importStops(rows, ctx, note);
  else if (kind === "schedules") await importSchedules(rows, ctx, note);
  else if (kind === "passengers") await importPassengers(rows, ctx, note);

  if (!ctx.dryRun) {
    await audit(ctx.actorUserId, "import_commit", "import", kind, `${kind}: +${created} ~${updated} skip ${skipped} err ${errors}`, ctx.ip);
  }
  return { dryRun: ctx.dryRun, kind, created, updated, skipped, errors, preview, temps: ctx.dryRun ? [] : temps };
}

type Note = (row: number, action: ImportPreviewRow["action"], key: string, message?: string) => void;

async function importParks(rows: Record<string, string>[], ctx: ImportContext, note: Note) {
  const platform = ctx.tenantIds === null;
  const existing = await db.select().from(schema.parks);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!, line = i + 2;
    const parsed = parkFromInput(row);
    if (parsed.error || !parsed.data) { note(line, "error", get(row, "name") || `row ${line}`, parsed.error); continue; }
    const d = parsed.data;
    const opName = get(row, "operator");
    let tenantId: string | null = null;
    if (opName) {
      const op = await findOperator(opName, ctx);
      if (!op) { note(line, "error", d.name, `Operator not found: ${opName}`); continue; }
      tenantId = op.id;
    } else if (!platform) {
      if (ctx.defaultTenantId && (!ctx.tenantIds || ctx.tenantIds.includes(ctx.defaultTenantId))) tenantId = ctx.defaultTenantId;
      else { note(line, "error", d.name, "Say which operator this park belongs to, or import as a platform admin for the shared list."); continue; }
    }
    const hit = tenantId
      ? existing.find((p) => p.tenantId === tenantId && p.name.toLowerCase() === d.name.toLowerCase())
      : existing.find((p) => p.tenantId == null && parkKey(p.name, p.state) === parkKey(d.name, d.state));
    if (hit) {
      if (ctx.dryRun) { note(line, "update", d.name, `${d.state ?? ""} ${d.zone ?? ""}`.trim()); continue; }
      await db.update(schema.parks).set({ ...d, tenantId, updatedAt: new Date() }).where(eq(schema.parks.id, hit.id));
      Object.assign(hit, d, { tenantId });
      note(line, "update", d.name);
    } else {
      if (ctx.dryRun) { note(line, "create", d.name, `${d.state ?? ""} ${d.zone ?? ""}`.trim()); continue; }
      const [ins] = await db.insert(schema.parks).values({ ...d, tenantId }).returning();
      existing.push(ins);
      note(line, "create", d.name);
    }
  }
}

async function importOperators(rows: Record<string, string>[], ctx: ImportContext, note: Note) {
  if (ctx.tenantIds !== null) { note(0, "error", "operators", "Only the platform admin can import operators."); return; }
  const existing = await db.select().from(schema.tenants);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!, line = i + 2;
    const name = get(row, "name");
    if (name.length < 2) { note(line, "error", name || `row ${line}`, "Company name is required."); continue; }
    const slug = get(row, "slug") || slugify(name);
    const phone = get(row, "phone") ? (normalizeNgPhone(get(row, "phone")) ?? get(row, "phone")) : null;
    const vals = {
      name, slug, type: "company" as const,
      cacNumber: get(row, "cacNumber") || null, frscPermit: get(row, "frscPermit") || null,
      phone, email: get(row, "email") || null,
      status: statusActive(get(row, "status")) ? "active" : "suspended",
    };
    const hit = existing.find((t) => t.name.toLowerCase() === name.toLowerCase() || t.slug === slug);
    if (hit) {
      if (ctx.dryRun) { note(line, "update", name); continue; }
      await db.update(schema.tenants).set({ ...vals, updatedAt: new Date() }).where(eq(schema.tenants.id, hit.id));
      Object.assign(hit, vals);
      note(line, "update", name);
    } else {
      if (ctx.dryRun) { note(line, "create", name); continue; }
      const [ins] = await db.insert(schema.tenants).values(vals).returning();
      existing.push(ins);
      note(line, "create", name);
    }
  }
}

async function importStaff(rows: Record<string, string>[], ctx: ImportContext, note: Note, temps: ImportResult["temps"]) {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!, line = i + 2;
    if (get(row, "password") || Object.keys(row).some((k) => k.toLowerCase().includes("password"))) {
      note(line, "error", get(row, "username") || `row ${line}`, "Do not put passwords in the file. Temporary passwords are issued on commit.");
      continue;
    }
    const displayName = get(row, "displayName") || `${get(row, "firstName")} ${get(row, "lastName")}`.trim();
    let username = get(row, "username").toLowerCase();
    if (!username && displayName) username = slugify(displayName).replace(/-/g, ".").slice(0, 30);
    if (!/^[a-z0-9._-]{3,30}$/.test(username)) { note(line, "error", username || displayName, "Username: 3–30 letters, digits, dot, dash or underscore."); continue; }
    const role = get(row, "role").toLowerCase() || "park_clerk";
    const allowed = ["owner_admin", "control_operator", "park_clerk", "central_operator", "corridor_admin", "agency_officer"];
    if (!allowed.includes(role)) { note(line, "error", username, `Unknown role: ${role}`); continue; }
    if (role === "driver") { note(line, "error", username, "Import drivers on the Drivers template (they need licence fields)."); continue; }
    const op = await findOperator(get(row, "operator"), ctx);
    if (!op) { note(line, "error", username, "Operator or organisation is required and must already exist."); continue; }
    if (ctx.tenantIds && !OWNER_ASSIGNABLE.includes(role as never)) { note(line, "error", username, "You cannot assign that role."); continue; }
    const phone = get(row, "phone") ? toE164Ng(get(row, "phone")) : null;
    if (get(row, "phone") && !phone) { note(line, "error", username, "Phone is not a valid Nigerian number."); continue; }
    const email = get(row, "email") || null;
    const [existing] = await db.select().from(schema.users).where(eq(schema.users.username, username));
    const byPhone = phone ? (await db.select().from(schema.users).where(eq(schema.users.phone, phone)))[0] : null;
    if (existing && byPhone && existing.id !== byPhone.id) { note(line, "error", username, "That phone number is already in use."); continue; }
    const hit = existing ?? byPhone;
    if (hit) {
      const ids = await checkLoginIds({ email: email ?? "", phone: phone ?? "" }, hit.id);
      if (!ids.ok) { note(line, "error", username, ids.error); continue; }
      if (ctx.dryRun) { note(line, "update", username, displayName); continue; }
      await db.update(schema.users).set({ displayName: displayName || hit.displayName, phone: ids.phone ?? hit.phone, email: ids.email ?? hit.email }).where(eq(schema.users.id, hit.id));
      await db.insert(schema.memberships).values({ userId: hit.id, tenantId: op.id, role: role as never }).onConflictDoNothing();
      note(line, "update", username);
    } else {
      if (displayName.length < 3) { note(line, "error", username, "Full name needs at least 3 characters."); continue; }
      if (ctx.dryRun) { note(line, "create", username, displayName); continue; }
      const ids = await checkLoginIds({ username, email: email ?? "", phone: phone ?? "" });
      if (!ids.ok) { note(line, "error", username, ids.error); continue; }
      const pw = tempPassword();
      const [u] = await db.insert(schema.users).values({
        username: ids.username ?? username, displayName, phone: ids.phone, email: ids.email, passwordHash: await hashPassword(pw), mustChangePassword: true, createdBy: ctx.actorUserId,
      }).returning();
      await db.insert(schema.memberships).values({ userId: u.id, tenantId: op.id, role: role as never });
      temps!.push({ label: displayName, username, password: pw });
      note(line, "create", username);
    }
  }
}

async function importVehicles(rows: Record<string, string>[], ctx: ImportContext, note: Note) {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!, line = i + 2;
    const plate = get(row, "plate").toUpperCase().replace(/\s+/g, "-");
    if (plate.length < 5 || plate.length > 15) { note(line, "error", plate || `row ${line}`, "Plate is required (5–15 characters)."); continue; }
    const op = await findOperator(get(row, "operator"), ctx);
    if (!op) { note(line, "error", plate, "Operator is required and must already exist."); continue; }
    const seats = intOrNull(get(row, "seats") || get(row, "capacity"), 1, 80) ?? 18;
    const year = intOrNull(get(row, "year"), 1980, 2100);
    const st = fleetStatus(get(row, "status"));
    const vals = {
      tenantId: op.id, plate, model: get(row, "model") || null, seats,
      color: get(row, "color") || null, year, chassis: get(row, "chassis") || null,
      insuranceExpires: ymd(get(row, "insuranceExpires")) || null,
      roadworthinessExpires: ymd(get(row, "roadworthinessExpires")) || null,
      fleetStatus: st, active: st === "active",
    };
    const [hit] = await db.select().from(schema.vehicles).where(and(eq(schema.vehicles.tenantId, op.id), eq(schema.vehicles.plate, plate)));
    const imei = get(row, "imei").replace(/\D/g, "");
    if (hit) {
      if (ctx.dryRun) { note(line, "update", plate, op.name); continue; }
      await db.update(schema.vehicles).set(vals).where(eq(schema.vehicles.id, hit.id));
      if (imei.length === 15) {
        const [dev] = await db.select().from(schema.devices).where(eq(schema.devices.vehicleId, hit.id));
        if (dev) await db.update(schema.devices).set({ identifier: imei }).where(eq(schema.devices.id, dev.id));
        else await db.insert(schema.devices).values({ vehicleId: hit.id, kind: "tracker", identifier: imei, model: "Teltonika FMC130", protocol: "teltonika" });
      }
      note(line, "update", plate);
    } else {
      if (ctx.dryRun) { note(line, "create", plate, op.name); continue; }
      const [ins] = await db.insert(schema.vehicles).values(vals).returning();
      if (imei.length === 15) await db.insert(schema.devices).values({ vehicleId: ins.id, kind: "tracker", identifier: imei, model: "Teltonika FMC130", protocol: "teltonika" });
      note(line, "create", plate);
    }
  }
}

async function importDrivers(rows: Record<string, string>[], ctx: ImportContext, note: Note, temps: ImportResult["temps"]) {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!, line = i + 2;
    if (Object.keys(row).some((k) => k.toLowerCase().includes("password") || k.toLowerCase().endsWith("pin"))) {
      note(line, "error", get(row, "firstName") || `row ${line}`, "Do not put passwords or PINs in the file.");
      continue;
    }
    const displayName = get(row, "displayName") || `${get(row, "firstName")} ${get(row, "lastName")}`.trim();
    if (displayName.length < 3) { note(line, "error", displayName || `row ${line}`, "First and last name are required."); continue; }
    const op = await findOperator(get(row, "operator"), ctx);
    if (!op) { note(line, "error", displayName, "Operator is required and must already exist."); continue; }
    const phoneRaw = get(row, "phone");
    const phone = phoneRaw ? toE164Ng(phoneRaw) : null;
    if (phoneRaw && !phone) { note(line, "error", displayName, "Phone is not a valid Nigerian number."); continue; }
    let username = get(row, "username").toLowerCase();
    if (!username) username = slugify(displayName).replace(/-/g, ".").slice(0, 30);
    const st = get(row, "status").toLowerCase();
    const userStatus = st === "suspended" ? "suspended" : st === "inactive" || st === "retired" ? "retired" : "active";
    const nin = get(row, "nin").replace(/\D/g, "");
    const nokPhone = get(row, "nokPhone") ? normalizeNgPhone(get(row, "nokPhone")) : null;
    const drvVals = {
      licenseNo: get(row, "licenseNo") || null,
      licenseExpires: ymd(get(row, "licenseExpires")) || null,
      bloodGroup: get(row, "bloodGroup") || null,
      ninEnc: nin.length === 11 ? encrypt(nin) : null,
      ninHash: nin.length === 11 ? hmac(nin, "nin") : null,
      ninVerified: false,
      nokNameEnc: get(row, "nokName") ? encrypt(get(row, "nokName")) : null,
      nokPhoneEnc: nokPhone ? encrypt(nokPhone) : null,
    };
    const existingUsers = await db.select().from(schema.users);
    const byUser = existingUsers.find((u) => u.username === username);
    const byPhone = phone ? existingUsers.find((u) => u.phone === phone) : null;
    const byName = existingUsers.find((u) => u.displayName.toLowerCase() === displayName.toLowerCase());
    // Prefer a driver already attached to this operator.
    let hit = byUser ?? byPhone ?? null;
    if (!hit && byName) {
      const [d] = await db.select().from(schema.drivers).where(eq(schema.drivers.userId, byName.id));
      if (d && d.tenantId === op.id) hit = byName;
    }
    if (hit) {
      if (ctx.dryRun) { note(line, "update", displayName, username); continue; }
      await db.update(schema.users).set({ displayName, phone: phone ?? hit.phone, status: userStatus }).where(eq(schema.users.id, hit.id));
      const [d] = await db.select().from(schema.drivers).where(eq(schema.drivers.userId, hit.id));
      if (d) await db.update(schema.drivers).set(drvVals).where(eq(schema.drivers.userId, hit.id));
      else await db.insert(schema.drivers).values({ userId: hit.id, tenantId: op.id, ...drvVals });
      await db.insert(schema.memberships).values({ userId: hit.id, tenantId: op.id, role: "driver" }).onConflictDoNothing();
      note(line, "update", displayName);
    } else {
      // Unique username if taken
      let uname = username, n = 2;
      while (existingUsers.some((u) => u.username === uname)) { uname = `${username.slice(0, 24)}${n}`; n++; }
      if (ctx.dryRun) { note(line, "create", displayName, uname); continue; }
      const pw = tempPassword();
      const [u] = await db.insert(schema.users).values({
        username: uname, displayName, phone, passwordHash: await hashPassword(pw), mustChangePassword: true, status: userStatus, createdBy: ctx.actorUserId,
      }).returning();
      await db.insert(schema.memberships).values({ userId: u.id, tenantId: op.id, role: "driver" });
      await db.insert(schema.drivers).values({ userId: u.id, tenantId: op.id, ...drvVals });
      temps!.push({ label: displayName, username: uname, password: pw });
      existingUsers.push(u);
      note(line, "create", displayName);
    }
  }
}

async function importRoutes(rows: Record<string, string>[], ctx: ImportContext, note: Note) {
  const opsAll = ctx.applyRoutesToAllOperators && ctx.tenantIds === null
    ? await db.select().from(schema.tenants).where(sql`${schema.tenants.type} in ('company','park','fleet') and ${schema.tenants.status} = 'active'`)
    : null;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!, line = i + 2;
    const origin = get(row, "origin") || get(row, "routeOrigin");
    const dest = get(row, "destination") || get(row, "routeDestination");
    if (!origin || !dest || origin.toLowerCase() === dest.toLowerCase()) { note(line, "error", `${origin} → ${dest}`, "Origin and destination parks are required and must differ."); continue; }
    const opName = get(row, "operator");
    let targets = opName ? [await findOperator(opName, ctx)] : (opsAll ?? (ctx.defaultTenantId ? [await findOperator("", { ...ctx, defaultTenantId: ctx.defaultTenantId })] : []));
    targets = targets.filter(Boolean);
    if (!targets.length) { note(line, "error", `${origin} → ${dest}`, opName ? `Operator not found: ${opName}` : "Say which operator, or run a platform seed to apply the route to every operator."); continue; }
    const parks = await db.select().from(schema.parks);
    const findPark = (n: string) => parks.find((p) => p.name.toLowerCase() === n.toLowerCase());
    const a = findPark(origin), b = findPark(dest);
    if (!a || !b) { note(line, "error", `${origin} → ${dest}`, !a ? `Park not found: ${origin}` : `Park not found: ${dest}`); continue; }
    const fare = get(row, "fareKobo") ? intOrNull(get(row, "fareKobo"), 0) : parseFareNaira(get(row, "fareNaira"));
    const minutes = intOrNull(get(row, "expectedMinutes"), 10, 3000);
    const km = Number(get(row, "distanceKm"));
    const active = statusActive(get(row, "status"));
    let path: LngLat[] = [[a.lon, a.lat], [b.lon, b.lat]];
    let source = "straight-line";
    if (!ctx.dryRun) {
      try {
        const geo = await routeGeometry([[a.lon, a.lat], [b.lon, b.lat]]);
        path = geo.path; source = geo.source;
      } catch { /* straight line */ }
    }
    const expectedMinutes = minutes ?? (Math.round(((Number.isFinite(km) ? km : 0) / 60) * 60) || 120);
    for (const op of targets) {
      if (!op) continue;
      const name = `${a.name} → ${b.name}`;
      const [hit] = await db.select().from(schema.routes).where(and(eq(schema.routes.tenantId, op.id), eq(schema.routes.originParkId, a.id), eq(schema.routes.destParkId, b.id)));
      const also = hit ?? (await db.select().from(schema.routes).where(and(eq(schema.routes.tenantId, op.id), eq(schema.routes.origin, a.name), eq(schema.routes.destination, b.name))))[0];
      const vals = {
        tenantId: op.id, name, origin: a.name, destination: b.name, originParkId: a.id, destParkId: b.id,
        path, expectedMinutes, fareKobo: fare, active, source, bufferM: 1000,
      };
      const key = `${op.name}: ${name}`;
      if (also) {
        if (ctx.dryRun) { note(line, "update", key); continue; }
        await db.update(schema.routes).set({ ...vals, path: also.path?.length > 2 ? also.path : path, source: also.path?.length > 2 ? also.source : source }).where(eq(schema.routes.id, also.id));
        note(line, "update", key);
      } else {
        if (ctx.dryRun) { note(line, "create", key); continue; }
        await db.insert(schema.routes).values(vals);
        note(line, "create", key);
      }
    }
  }
}

async function importStops(rows: Record<string, string>[], ctx: ImportContext, note: Note) {
  const opsAll = ctx.applyRoutesToAllOperators && ctx.tenantIds === null
    ? await db.select().from(schema.tenants).where(sql`${schema.tenants.type} in ('company','park','fleet') and ${schema.tenants.status} = 'active'`)
    : null;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!, line = i + 2;
    const origin = get(row, "routeOrigin") || get(row, "origin");
    const dest = get(row, "routeDestination") || get(row, "destination");
    const parkName = get(row, "name") || get(row, "park");
    const seq = intOrNull(get(row, "sequence"), 1, 50);
    if (!origin || !dest || !parkName || !seq) { note(line, "error", parkName || `row ${line}`, "Route origin, destination, stop park and sequence are required."); continue; }
    const [stopPark] = (await db.select().from(schema.parks)).filter((p) => p.name.toLowerCase() === parkName.toLowerCase());
    if (!stopPark) { note(line, "error", parkName, `Park not found: ${parkName}`); continue; }
    const opName = get(row, "operator");
    let targets = opName ? [await findOperator(opName, ctx)] : (opsAll ?? []);
    targets = targets.filter(Boolean);
    if (!targets.length) {
      // Fall back: apply to every route that matches origin→dest.
      const routes = await db.select().from(schema.routes).where(and(eq(schema.routes.origin, origin), eq(schema.routes.destination, dest)));
      if (!routes.length) { note(line, "error", `${origin} → ${dest}`, "No matching route. Import routes first."); continue; }
      for (const rt of routes) await upsertStop(rt.id, stopPark, seq, row, line, `${rt.origin} → ${rt.destination} #${seq}`, ctx, note);
      continue;
    }
    for (const op of targets) {
      if (!op) continue;
      const [rt] = await db.select().from(schema.routes).where(and(eq(schema.routes.tenantId, op.id), eq(schema.routes.origin, origin), eq(schema.routes.destination, dest)));
      if (!rt) { note(line, "error", `${op.name}: ${origin} → ${dest}`, "Route not found for this operator. Import routes first."); continue; }
      await upsertStop(rt.id, stopPark, seq, row, line, `${op.name}: ${origin} → ${dest} #${seq}`, ctx, note);
    }
  }
}

async function upsertStop(routeId: string, park: { id: string; name: string }, seq: number, row: Record<string, string>, line: number, key: string, ctx: ImportContext, note: Note) {
  const fare = get(row, "fareKobo") ? intOrNull(get(row, "fareKobo"), 0) : parseFareNaira(get(row, "fareFromOrigin") || get(row, "fareNaira"));
  const vals = {
    routeId, parkId: park.id, name: park.name, sequence: seq,
    distFromOriginKm: get(row, "distFromOriginKm") ? Number(get(row, "distFromOriginKm")) : null,
    fareFromOriginKobo: fare, travelTimeMin: intOrNull(get(row, "travelTimeMin"), 0, 3000),
    notes: get(row, "notes") || null,
  };
  const [hit] = await db.select().from(schema.routeStops).where(and(eq(schema.routeStops.routeId, routeId), eq(schema.routeStops.sequence, seq)));
  if (hit) {
    if (ctx.dryRun) { note(line, "update", key); return; }
    await db.update(schema.routeStops).set(vals).where(eq(schema.routeStops.id, hit.id));
    note(line, "update", key);
  } else {
    if (ctx.dryRun) { note(line, "create", key); return; }
    await db.insert(schema.routeStops).values(vals);
    note(line, "create", key);
  }
}

async function importSchedules(rows: Record<string, string>[], ctx: ImportContext, note: Note) {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!, line = i + 2;
    const op = await findOperator(get(row, "operator"), ctx);
    if (!op) { note(line, "error", `row ${line}`, "Operator is required."); continue; }
    const origin = get(row, "origin"), dest = get(row, "destination"), plate = get(row, "plate").toUpperCase();
    const departTime = get(row, "departTime");
    if (!validTime(departTime)) { note(line, "error", plate || `row ${line}`, "departTime must be HH:MM (24-hour, Lagos)."); continue; }
    const days = normDays(get(row, "days") || "1234567");
    const validFrom = ymd(get(row, "validFrom")) || new Date().toISOString().slice(0, 10);
    const [rt] = await db.select().from(schema.routes).where(and(eq(schema.routes.tenantId, op.id), eq(schema.routes.origin, origin), eq(schema.routes.destination, dest)));
    if (!rt) { note(line, "error", `${origin} → ${dest}`, "Route not found. Import routes first."); continue; }
    const [veh] = await db.select().from(schema.vehicles).where(and(eq(schema.vehicles.tenantId, op.id), eq(schema.vehicles.plate, plate)));
    if (!veh) { note(line, "error", plate, "Vehicle not found for this operator."); continue; }
    const fare = get(row, "fareKobo") ? intOrNull(get(row, "fareKobo"), 0) : parseFareNaira(get(row, "fareNaira"));
    const key = `${op.name} ${departTime} ${plate}`;
    const [hit] = await db.select().from(schema.schedules).where(and(
      eq(schema.schedules.tenantId, op.id), eq(schema.schedules.routeId, rt.id), eq(schema.schedules.vehicleId, veh.id),
      eq(schema.schedules.departTime, departTime), eq(schema.schedules.days, days), eq(schema.schedules.validFrom, validFrom),
    ));
    const vals = {
      tenantId: op.id, routeId: rt.id, vehicleId: veh.id, parkId: rt.originParkId, destParkId: rt.destParkId,
      departTime, days, validFrom, validTo: ymd(get(row, "validTo")) || null, fareKobo: fare, active: statusActive(get(row, "status")),
    };
    if (hit) {
      if (ctx.dryRun) { note(line, "update", key); continue; }
      await db.update(schema.schedules).set({ ...vals, updatedAt: new Date() }).where(eq(schema.schedules.id, hit.id));
      note(line, "update", key);
    } else {
      if (ctx.dryRun) { note(line, "create", key); continue; }
      await db.insert(schema.schedules).values({ ...vals, createdBy: ctx.actorUserId });
      note(line, "create", key);
    }
  }
}

/** Manifest rows for open trips. Clerk-scoped (ctx.tenantIds), never overwrites a seat, NIN optional and encrypted with a lookup hash. */
async function importPassengers(rows: Record<string, string>[], ctx: ImportContext, note: Note) {
  const { cleanNin } = await import("@/lib/verification");
  const { parsePaymentMethod } = await import("@/lib/money");
  const trips = new Map<string, typeof schema.trips.$inferSelect & { seats: number }>();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!, line = i + 2;
    const code = get(row, "tripCode").toUpperCase();
    const seat = intOrNull(get(row, "seat"), 1, 80);
    const key = `${code} seat ${seat ?? "?"}`;
    if (!code || seat == null) { note(line, "error", key, "tripCode and seat (1–80) are required."); continue; }
    if (!trips.has(code)) {
      const [t] = await db.select({ t: schema.trips, seats: schema.vehicles.seats }).from(schema.trips).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId)).where(eq(schema.trips.code, code));
      if (t) trips.set(code, { ...t.t, seats: t.seats });
    }
    const t = trips.get(code);
    if (!t || (ctx.tenantIds && !ctx.tenantIds.includes(t.tenantId))) { note(line, "error", key, "Trip not found for your operator."); continue; }
    if (t.manifestClosedAt || !["scheduled", "boarding"].includes(t.status)) { note(line, "error", key, "The trip's manifest is closed."); continue; }
    if (seat > t.seats) { note(line, "error", key, `The vehicle has ${t.seats} seats.`); continue; }
    const name = get(row, "name");
    if (name.length < 2) { note(line, "error", key, "Name is required."); continue; }
    if (!/^(y|yes|true|1|on)$/i.test(get(row, "consent"))) { note(line, "error", key, "consent must be yes (the passenger agreed to the privacy notice)."); continue; }
    const phoneRaw = get(row, "phone");
    const phone = phoneRaw ? normalizeNgPhone(phoneRaw) : null;
    if (phoneRaw && !phone) { note(line, "error", key, "Phone is not a valid Nigerian number."); continue; }
    const nok = normalizeNgPhone(get(row, "nokPhone"));
    if (!nok || get(row, "nokName").length < 2) { note(line, "error", key, "Next of kin name and a valid phone are required."); continue; }
    if (phone && phone === nok) { note(line, "error", key, "Next of kin must be a different phone."); continue; }
    const nin = cleanNin(get(row, "nin"));
    if (get(row, "nin") && nin.length !== 11) { note(line, "error", key, "NIN must be 11 digits, or blank."); continue; }
    const [taken] = await db.select({ id: schema.passengers.id }).from(schema.passengers).where(and(eq(schema.passengers.tripId, t.id), eq(schema.passengers.seatNo, seat)));
    const [held] = await db.select({ id: schema.bookings.id }).from(schema.bookings).where(and(eq(schema.bookings.tripId, t.id), eq(schema.bookings.seatNo, seat), sql`(${schema.bookings.status} = 'paid' or (${schema.bookings.status} = 'held' and ${schema.bookings.holdExpiresAt} > now()))`));
    if (taken || held) { note(line, "skip", key, held ? "Seat is held by an online booking." : "Seat already on the manifest."); continue; }
    if (ctx.dryRun) { note(line, "create", key); continue; }
    const fareRaw = get(row, "fareNaira");
    try {
      await db.insert(schema.passengers).values({
        tripId: t.id, seatNo: seat, nameEnc: encrypt(name), phoneEnc: phone ? encrypt(phone) : null, phoneHash: phone ? hmac(phone, "phone") : null,
        nokNameEnc: encrypt(get(row, "nokName")), nokPhoneEnc: encrypt(nok), nokRelationship: get(row, "nokRelationship") || null,
        ageBand: ["adult", "child", "senior"].includes(get(row, "ageBand").toLowerCase()) ? get(row, "ageBand").toLowerCase() : "adult",
        ninEnc: nin ? encrypt(nin) : null, ninHash: nin ? hmac(nin, "nin") : null, checks: phone ? { phonePresent: true } : {}, verificationLevel: 0,
        farePaidKobo: fareRaw ? parseFareNaira(fareRaw) : t.fareKobo, paymentMethod: parsePaymentMethod(get(row, "paymentMethod")) ?? null,
        source: "import", createdBy: ctx.actorUserId,
      });
      note(line, "create", key);
    } catch { note(line, "skip", key, "Seat was taken while importing."); }
  }
}
