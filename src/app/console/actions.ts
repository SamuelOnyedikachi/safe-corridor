"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db, schema } from "@/db";
import { getViewer, hashPassword, clientIp } from "@/lib/auth";
import { tenantIdsWith } from "@/lib/permissions";
import { route } from "@/lib/map/company";
import { TOWNS } from "@/lib/towns";
import { audit } from "@/lib/audit";
import { normalizeNgPhone } from "@/lib/phone";

export type S = { error?: string; ok?: string };
async function owner(tenantId: string) {
  const v = await getViewer();
  if (!v || !(v.isSuperAdmin || tenantIdsWith(v, ["owner_admin"]).includes(tenantId))) throw new Error("Forbidden");
  return v;
}

export async function addRoute(_: S, fd: FormData): Promise<S> {
  const tenantId = String(fd.get("tenantId")); const v = await owner(tenantId);
  const a = TOWNS.find((t) => t.name === fd.get("from")), b = TOWNS.find((t) => t.name === fd.get("to"));
  if (!a || !b || a === b) return { error: "Pick two different towns." };
  const r = await route([a.at, b.at]);
  const expected = Number(fd.get("expectedMinutes")) || Math.round((r.durationMin ?? (r.distanceKm / 60) * 60) * 1.25 + 30);
  await db.insert(schema.routes).values({ tenantId, name: `${a.name} – ${b.name}`, origin: a.name, destination: b.name, path: r.path, expectedMinutes: expected, bufferM: Number(fd.get("bufferM")) || 1000, source: r.source });
  await audit(v.user.id, "route_create", "route", null, `${a.name}-${b.name} via ${r.source}`, await clientIp());
  revalidatePath("/console");
  return { ok: r.source === "company" ? `Route saved: ${r.distanceKm.toFixed(0)} km road route from our map.` : "Map routing unavailable. Saved a straight line; redraw later." };
}

const Veh = z.object({ tenantId: z.string().uuid(), plate: z.string().trim().min(5).max(12), model: z.string().max(40).optional(), seats: z.coerce.number().int().min(1).max(80), imei: z.string().regex(/^\d{15}$/).optional().or(z.literal("")), trackerModel: z.string().max(40).optional() });
export async function addVehicle(_: S, fd: FormData): Promise<S> {
  const p = Veh.safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Plate, seats and a 15-digit IMEI (if any) are required." };
  const v = await owner(p.data.tenantId);
  try {
    const [veh] = await db.insert(schema.vehicles).values({ tenantId: p.data.tenantId, plate: p.data.plate.toUpperCase(), model: p.data.model || null, seats: p.data.seats }).returning();
    if (p.data.imei) await db.insert(schema.devices).values({ vehicleId: veh.id, kind: "tracker", identifier: p.data.imei, model: p.data.trackerModel || "Teltonika FMC130", protocol: "teltonika" });
    await audit(v.user.id, "vehicle_create", "vehicle", veh.id, null, await clientIp());
  } catch { return { error: "That plate or IMEI already exists." }; }
  revalidatePath("/console");
  return { ok: "Vehicle added." };
}

const Drv = z.object({ tenantId: z.string().uuid(), displayName: z.string().trim().min(3), username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,30}$/), phone: z.string(), password: z.string().min(10), cancelPin: z.string().regex(/^\d{4,6}$/), duressPin: z.string().regex(/^\d{4,6}$/), licenseNo: z.string().max(30).optional() });
export async function addDriver(_: S, fd: FormData): Promise<S> {
  const p = Drv.safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Check fields: password 10+ chars, PINs 4–6 digits." };
  if (p.data.cancelPin === p.data.duressPin) return { error: "Cancel PIN and duress PIN must differ." };
  const v = await owner(p.data.tenantId);
  try {
    const [u] = await db.insert(schema.users).values({ username: p.data.username, displayName: p.data.displayName, phone: normalizeNgPhone(p.data.phone), passwordHash: await hashPassword(p.data.password) }).returning();
    await db.insert(schema.memberships).values({ userId: u.id, tenantId: p.data.tenantId, role: "driver" });
    await db.insert(schema.drivers).values({ userId: u.id, tenantId: p.data.tenantId, licenseNo: p.data.licenseNo || null, cancelPinHash: await hashPassword(p.data.cancelPin), duressPinHash: await hashPassword(p.data.duressPin) });
    await audit(v.user.id, "driver_create", "user", u.id, null, await clientIp());
  } catch { return { error: "Username already taken." }; }
  revalidatePath("/console");
  return { ok: "Driver added. Share the username and password in person." };
}
