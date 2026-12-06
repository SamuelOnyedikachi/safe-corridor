"use server";
import { getActiveViewer } from "@/lib/guard";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { hashPassword, clientIp, revokeSessions, tempPassword } from "@/lib/auth";
import { tenantIdsWith } from "@/lib/permissions";
import { route } from "@/lib/map/company";
import { TOWNS } from "@/lib/towns";
import { audit } from "@/lib/audit";
import { hmac, encrypt } from "@/lib/crypto";
import { normalizeNgPhone } from "@/lib/phone";
import { checkLoginIds } from "@/lib/loginIdent";
import type { ActionResult } from "@/components/admin/ActionForm";

export type S = ActionResult;
async function owner(tenantId: string) {
  const v = await getActiveViewer();
  if (!v || v.user.mustChangePassword || !(v.isSuperAdmin || tenantIdsWith(v, ["owner_admin"]).includes(tenantId))) throw new Error("Forbidden");
  return v;
}
const done = (ok: string): S => { revalidatePath("/console"); return { ok }; };
const ip = () => clientIp();
const inNigeria = (lat: number, lon: number) => lat >= 3.5 && lat <= 14.5 && lon >= 2 && lon <= 15.5;

/* ---------- Routes ---------- */

export async function addRoute(_: S, fd: FormData): Promise<S> {
  const tenantId = String(fd.get("tenantId")); const v = await owner(tenantId);
  const a = TOWNS.find((t) => t.name === fd.get("from")), b = TOWNS.find((t) => t.name === fd.get("to"));
  if (!a || !b || a === b) return { error: "Pick two different towns." };
  const r = await route([a.at, b.at]);
  const expected = Number(fd.get("expectedMinutes")) || Math.round((r.durationMin ?? (r.distanceKm / 60) * 60) * 1.25 + 30);
  const [row] = await db.insert(schema.routes).values({ tenantId, name: `${a.name} – ${b.name}`, origin: a.name, destination: b.name, path: r.path, expectedMinutes: expected, bufferM: Number(fd.get("bufferM")) || 1000, source: r.source }).returning();
  await audit(v.user.id, "route_create", "route", row.id, `${a.name}-${b.name} via ${r.source}`, await ip());
  return done(r.source === "company" ? `Route saved: ${r.distanceKm.toFixed(0)} km road route.` : "Road routing unavailable. Saved a straight line; edit it later.");
}

const RouteEdit = z.object({ name: z.string().trim().min(3).max(80), expectedMinutes: z.coerce.number().int().min(10).max(3000), bufferM: z.coerce.number().int().min(200).max(20000), fareNaira: z.string().optional() });
export async function updateRoute(id: string, _: S, fd: FormData): Promise<S> {
  const [r] = await db.select().from(schema.routes).where(eq(schema.routes.id, id)); if (!r) return { error: "Not found." };
  const v = await owner(r.tenantId);
  const p = RouteEdit.safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Name 3–80 chars, expected time 10–3000 min, buffer 200–20000 m." };
  const { parseFareNaira } = await import("@/lib/money");
  const fareKobo = p.data.fareNaira ? parseFareNaira(p.data.fareNaira) : null;
  const { fareNaira: _f, ...rest } = p.data;
  await db.update(schema.routes).set({ ...rest, fareKobo: fareKobo ?? undefined }).where(eq(schema.routes.id, id));
  await audit(v.user.id, "route_update", "route", id, JSON.stringify(p.data), await ip());
  return done("Route saved.");
}
export async function setRouteActive(id: string, active: boolean, _: S): Promise<S> {
  const [r] = await db.select().from(schema.routes).where(eq(schema.routes.id, id)); if (!r) return { error: "Not found." };
  const v = await owner(r.tenantId);
  await db.update(schema.routes).set({ active }).where(eq(schema.routes.id, id));
  await audit(v.user.id, active ? "route_restore" : "route_retire", "route", id, r.name, await ip());
  return done(active ? "Route restored." : "Route retired. Trips already on it carry on; it can no longer be picked for new trips.");
}

/* ---------- Vehicles ---------- */

const Veh = z.object({ plate: z.string().trim().min(5).max(15), model: z.string().max(40).optional(), seats: z.coerce.number().int().min(1).max(80), kind: z.enum(["bus", "minibus", "coach", "car"]).optional(), imei: z.string().regex(/^\d{15}$/).optional().or(z.literal("")), trackerModel: z.string().max(40).optional(), color: z.string().max(30).optional(), year: z.coerce.number().int().min(1980).max(2100).optional().or(z.literal("")), chassis: z.string().max(40).optional(), insuranceExpires: z.string().optional(), roadworthinessExpires: z.string().optional(), fleetStatus: z.enum(["active","maintenance","decommissioned"]).optional() });
export async function addVehicle(_: S, fd: FormData): Promise<S> {
  const tenantId = String(fd.get("tenantId")); const v = await owner(tenantId);
  const p = Veh.safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Plate, seats and a 15-digit IMEI (if any) are required." };
  try {
    const [veh] = await db.insert(schema.vehicles).values({ tenantId, plate: p.data.plate.toUpperCase(), model: p.data.model || null, seats: p.data.seats, kind: p.data.kind ?? "bus", color: p.data.color || null, year: p.data.year ? Number(p.data.year) : null, chassis: p.data.chassis || null, insuranceExpires: p.data.insuranceExpires || null, roadworthinessExpires: p.data.roadworthinessExpires || null, fleetStatus: p.data.fleetStatus ?? "active" }).returning();
    if (p.data.imei) await db.insert(schema.devices).values({ vehicleId: veh.id, kind: "tracker", identifier: p.data.imei, model: p.data.trackerModel || "Teltonika FMC130", protocol: "teltonika" });
    await audit(v.user.id, "vehicle_create", "vehicle", veh.id, veh.plate, await ip());
  } catch { return { error: "That plate or IMEI already exists." }; }
  return done("Vehicle added.");
}
export async function updateVehicle(id: string, _: S, fd: FormData): Promise<S> {
  const [veh] = await db.select().from(schema.vehicles).where(eq(schema.vehicles.id, id)); if (!veh) return { error: "Not found." };
  const v = await owner(veh.tenantId);
  const p = Veh.safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Plate 5–12 chars, seats 1–80, IMEI 15 digits or blank." };
  try {
    await db.update(schema.vehicles).set({ plate: p.data.plate.toUpperCase(), model: p.data.model || null, seats: p.data.seats, kind: p.data.kind ?? veh.kind, color: p.data.color || null, year: p.data.year ? Number(p.data.year) : null, chassis: p.data.chassis || null, insuranceExpires: p.data.insuranceExpires || null, roadworthinessExpires: p.data.roadworthinessExpires || null, fleetStatus: p.data.fleetStatus ?? veh.fleetStatus }).where(eq(schema.vehicles.id, id));
    const [dev] = await db.select().from(schema.devices).where(eq(schema.devices.vehicleId, id));
    if (p.data.imei && dev && dev.identifier !== p.data.imei) await db.update(schema.devices).set({ identifier: p.data.imei }).where(eq(schema.devices.id, dev.id));
    else if (p.data.imei && !dev) await db.insert(schema.devices).values({ vehicleId: id, kind: "tracker", identifier: p.data.imei, model: "Teltonika FMC130", protocol: "teltonika" });
    else if (!p.data.imei && dev && fd.get("removeTracker") === "on") await db.delete(schema.devices).where(eq(schema.devices.id, dev.id));
  } catch { return { error: "That plate or IMEI is already used." }; }
  await audit(v.user.id, "vehicle_update", "vehicle", id, veh.plate !== p.data.plate.toUpperCase() ? `plate ${veh.plate} → ${p.data.plate.toUpperCase()}` : null, await ip());
  return done("Vehicle saved.");
}
export async function setVehicleActive(id: string, active: boolean, _: S): Promise<S> {
  const [veh] = await db.select().from(schema.vehicles).where(eq(schema.vehicles.id, id)); if (!veh) return { error: "Not found." };
  const v = await owner(veh.tenantId);
  await db.update(schema.vehicles).set({ active }).where(eq(schema.vehicles.id, id));
  await audit(v.user.id, active ? "vehicle_restore" : "vehicle_retire", "vehicle", id, veh.plate, await ip());
  return done(active ? "Vehicle back in service." : "Vehicle retired. Its history is kept.");
}

/* ---------- Drivers ---------- */

const Pin = z.string().regex(/^\d{4,6}$/);
const Drv = z.object({ displayName: z.string().trim().min(3).max(80), username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,30}$/), phone: z.string(), cancelPin: Pin, duressPin: Pin, licenseNo: z.string().max(30).optional(), licenseExpires: z.string().optional(), bloodGroup: z.string().max(8).optional(), nin: z.string().optional(), nokName: z.string().optional(), nokPhone: z.string().optional() });
export async function addDriver(_: S, fd: FormData): Promise<S> {
  const tenantId = String(fd.get("tenantId")); const v = await owner(tenantId);
  const p = Drv.safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Check fields: username 3–30 letters or digits, PINs 4–6 digits." };
  if (p.data.cancelPin === p.data.duressPin) return { error: "Cancel PIN and duress PIN must differ." };
  const ids = await checkLoginIds({ username: p.data.username, phone: p.data.phone });
  if (!ids.ok) return { error: ids.error };
  const phone = ids.phone;
  if (!phone) return { error: "Phone is not a valid Nigerian number." };
  const pw = tempPassword();
  try {
    const [u] = await db.insert(schema.users).values({ username: ids.username ?? p.data.username, displayName: p.data.displayName, phone, passwordHash: await hashPassword(pw), mustChangePassword: true, createdBy: v.user.id }).returning();
    await db.insert(schema.memberships).values({ userId: u.id, tenantId, role: "driver" });
    const nin = (p.data.nin ?? "").replace(/\D/g, "");
    const nokPhone = p.data.nokPhone ? normalizeNgPhone(p.data.nokPhone) : null;
    await db.insert(schema.drivers).values({ userId: u.id, tenantId, licenseNo: p.data.licenseNo || null, licenseExpires: p.data.licenseExpires || null, bloodGroup: p.data.bloodGroup || null, ninEnc: nin.length === 11 ? encrypt(nin) : null, ninHash: nin.length === 11 ? hmac(nin, "nin") : null, nokNameEnc: p.data.nokName ? encrypt(p.data.nokName) : null, nokPhoneEnc: nokPhone ? encrypt(nokPhone) : null, cancelPinHash: await hashPassword(p.data.cancelPin), duressPinHash: await hashPassword(p.data.duressPin) });
    await audit(v.user.id, "driver_create", "user", u.id, null, await ip());
  } catch { return { error: "That username or phone number is already in use." }; }
  revalidatePath("/console");
  return { ok: `Driver @${p.data.username} added.`, secret: pw, secretLabel: "Temporary password, shown once. Share in person." };
}

async function driverRow(userId: string) {
  const [d] = await db.select({ d: schema.drivers, u: schema.users }).from(schema.drivers).innerJoin(schema.users, eq(schema.users.id, schema.drivers.userId)).where(eq(schema.drivers.userId, userId));
  return d ?? null;
}
export async function updateDriver(userId: string, _: S, fd: FormData): Promise<S> {
  const d = await driverRow(userId); if (!d) return { error: "Not found." };
  const v = await owner(d.d.tenantId);
  const name = String(fd.get("displayName") ?? "").trim();
  const ids = await checkLoginIds({ phone: String(fd.get("phone") ?? "") }, userId);
  if (!ids.ok) return { error: ids.error };
  const phone = ids.phone;
  if (name.length < 3 || !phone) return { error: "Full name and a valid Nigerian phone are required." };
  await db.update(schema.users).set({ displayName: name, phone }).where(eq(schema.users.id, userId));
  const nin = String(fd.get("nin") ?? "").replace(/\D/g, "");
  const nokPhone = normalizeNgPhone(String(fd.get("nokPhone") ?? "")) || null;
  await db.update(schema.drivers).set({
    licenseNo: String(fd.get("licenseNo") ?? "").trim().slice(0, 30) || null,
    licenseExpires: String(fd.get("licenseExpires") ?? "").trim() || null,
    bloodGroup: String(fd.get("bloodGroup") ?? "").trim() || null,
    ninEnc: nin.length === 11 ? encrypt(nin) : undefined,
    ninHash: nin.length === 11 ? hmac(nin, "nin") : undefined,
    nokNameEnc: String(fd.get("nokName") ?? "").trim() ? encrypt(String(fd.get("nokName")).trim()) : undefined,
    nokPhoneEnc: nokPhone ? encrypt(nokPhone) : undefined,
  }).where(eq(schema.drivers.userId, userId));
  await audit(v.user.id, "driver_update", "user", userId, null, await ip());
  return done("Driver saved.");
}
export async function resetDriverPins(userId: string, _: S, fd: FormData): Promise<S> {
  const d = await driverRow(userId); if (!d) return { error: "Not found." };
  const v = await owner(d.d.tenantId);
  const c = Pin.safeParse(String(fd.get("cancelPin"))), du = Pin.safeParse(String(fd.get("duressPin")));
  if (!c.success || !du.success) return { error: "Both PINs need 4–6 digits." };
  if (c.data === du.data) return { error: "Cancel PIN and duress PIN must differ." };
  await db.update(schema.drivers).set({ cancelPinHash: await hashPassword(c.data), duressPinHash: await hashPassword(du.data) }).where(eq(schema.drivers.userId, userId));
  await audit(v.user.id, "driver_pin_reset", "user", userId, "cancel and duress PINs replaced", await ip());
  return done("PINs reset. Tell the driver in person.");
}
export async function resetDriverPassword(userId: string, _: S): Promise<S> {
  const d = await driverRow(userId); if (!d) return { error: "Not found." };
  const v = await owner(d.d.tenantId);
  const pw = tempPassword();
  await db.update(schema.users).set({ passwordHash: await hashPassword(pw), mustChangePassword: true }).where(eq(schema.users.id, userId));
  await revokeSessions(userId);
  await audit(v.user.id, "password_reset", "user", userId, "driver temporary password", await ip());
  revalidatePath("/console");
  return { ok: "Temporary password issued.", secret: pw };
}
export async function setDriverActive(userId: string, active: boolean, _: S): Promise<S> {
  const d = await driverRow(userId); if (!d) return { error: "Not found." };
  const v = await owner(d.d.tenantId);
  await db.update(schema.users).set({ status: active ? "active" : "retired" }).where(eq(schema.users.id, userId));
  if (!active) await revokeSessions(userId);
  await audit(v.user.id, active ? "driver_restore" : "driver_retire", "user", userId, null, await ip());
  return done(active ? "Driver restored." : "Driver retired and signed out.");
}

/* ---------- Parks ---------- */

const ParkF = z.object({ name: z.string().trim().min(3).max(80), lat: z.coerce.number(), lon: z.coerce.number(), radiusM: z.coerce.number().int().min(50).max(3000) });
export async function addPark(_: S, fd: FormData): Promise<S> {
  const tenantId = String(fd.get("tenantId")); const v = await owner(tenantId);
  const p = ParkF.safeParse(Object.fromEntries(fd));
  if (!p.success || !inNigeria(p.data.lat, p.data.lon)) return { error: "Name, a point inside Nigeria and a radius of 50–3000 m are required." };
  const [row] = await db.insert(schema.parks).values({ tenantId, ...p.data }).returning();
  await audit(v.user.id, "park_create", "park", row.id, row.name, await ip());
  return done("Park added.");
}
export async function updatePark(id: string, _: S, fd: FormData): Promise<S> {
  const [pk] = await db.select().from(schema.parks).where(eq(schema.parks.id, id)); if (!pk) return { error: "Not found." };
  if (!pk.tenantId) return { error: "Shared platform parks are edited under Motor parks." };
  const v = await owner(pk.tenantId);
  const p = ParkF.safeParse(Object.fromEntries(fd));
  if (!p.success || !inNigeria(p.data.lat, p.data.lon)) return { error: "Name, a point inside Nigeria and a radius of 50–3000 m are required." };
  await db.update(schema.parks).set(p.data).where(eq(schema.parks.id, id));
  await audit(v.user.id, "park_update", "park", id, p.data.name, await ip());
  return done("Park saved.");
}
export async function setParkActive(id: string, active: boolean, _: S): Promise<S> {
  const [pk] = await db.select().from(schema.parks).where(eq(schema.parks.id, id)); if (!pk) return { error: "Not found." };
  if (!pk.tenantId) return { error: "Shared platform parks are edited under Motor parks." };
  const v = await owner(pk.tenantId);
  await db.update(schema.parks).set({ active }).where(eq(schema.parks.id, id));
  await audit(v.user.id, active ? "park_restore" : "park_retire", "park", id, pk.name, await ip());
  return done(active ? "Park restored." : "Park closed.");
}
