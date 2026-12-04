import { and, eq, isNull, or } from "drizzle-orm";
import { db, schema } from "@/db";
import { PARK_FACILITIES, type ParkFacility } from "@/db/schema";
import { normalizeState, parseZone, type Zone } from "./zones";
import { checkStateLga } from "./ngGeo";
import { normalizeNgPhone } from "./phone";

export const UNION_VALUES = ["NURTW", "RTEAN"] as const;
export type ManagingUnion = (typeof UNION_VALUES)[number];
export const FACILITY_LABEL: Record<ParkFacility, string> = {
  toilets: "Toilets", waiting_area: "Waiting area", parking: "Parking", security_post: "Security post",
  first_aid: "First aid", refreshments: "Refreshments", atm: "ATM", mosque: "Mosque", church: "Church", bus_bays: "Bus bays",
};

export const inNigeria = (lat: number, lon: number) => Number.isFinite(lat) && Number.isFinite(lon) && lat >= 3.5 && lat <= 14.5 && lon >= 2 && lon <= 15.5;

export function parseUnion(s: string | null | undefined): ManagingUnion | null {
  const v = String(s ?? "").trim().toUpperCase();
  return (UNION_VALUES as readonly string[]).includes(v) ? (v as ManagingUnion) : null;
}

export function parseFacilities(input: string | string[] | null | undefined): ParkFacility[] {
  const parts = Array.isArray(input) ? input : String(input ?? "").split(/[|,;]/);
  const out: ParkFacility[] = [];
  for (const raw of parts) {
    const k = raw.trim().toLowerCase().replace(/\s+/g, "_");
    const alias: Record<string, ParkFacility> = { toilet: "toilets", "waiting area": "waiting_area", security: "security_post", "first aid": "first_aid", "bus bay": "bus_bays", "bus bays": "bus_bays" };
    const id = (alias[k] ?? alias[raw.trim().toLowerCase()] ?? k) as ParkFacility;
    if ((PARK_FACILITIES as readonly string[]).includes(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

export type ParkFields = {
  name: string; lat: number; lon: number; radiusM: number;
  state: string | null; lga: string | null; address: string | null; zone: Zone | null;
  managingUnion: ManagingUnion | null;
  managerName: string | null; managerPhone: string | null; chairmanName: string | null; chairmanPhone: string | null;
  capacity: number | null; operatingHours: string | null; facilities: string[]; notes: string | null;
  active: boolean;
};

export function parkFromInput(r: Record<string, string | number | null | undefined>, fallback?: Partial<ParkFields>): { data?: ParkFields; error?: string } {
  const str = (k: string, max = 200) => { const v = String(r[k] ?? "").trim(); return v ? v.slice(0, max) : null; };
  const name = str("name", 120);
  if (!name || name.length < 2) return { error: "Park name is required." };
  const lat = Number(r.lat ?? r.latitude), lon = Number(r.lon ?? r.lng ?? r.longitude);
  if (!inNigeria(lat, lon)) return { error: "Latitude and longitude must be inside Nigeria." };
  const geo = checkStateLga(str("state") ?? str("stateName"), str("lga") ?? str("lgaName"));
  if (!geo.ok) return { error: geo.error };
  const state = geo.state ?? normalizeState(null);
  const zone = parseZone(str("zone"), state);
  const radius = Number(r.radiusM ?? r.radius_m ?? fallback?.radiusM ?? 300);
  const cap = r.capacity == null || r.capacity === "" ? null : Number(r.capacity);
  const status = String(r.status ?? (fallback?.active === false ? "inactive" : "active")).toLowerCase();
  const mgrPhone = str("managerPhone") ?? str("parkManagerPhone");
  const chPhone = str("chairmanPhone");
  return {
    data: {
      name, lat, lon, radiusM: Number.isFinite(radius) && radius >= 50 && radius <= 5000 ? Math.round(radius) : 300,
      state, lga: geo.lga, address: str("address", 300), zone,
      managingUnion: parseUnion(str("managingUnion") ?? str("union")),
      managerName: str("managerName") ?? str("parkManagerName"),
      managerPhone: mgrPhone ? (normalizeNgPhone(mgrPhone) ?? mgrPhone.slice(0, 20)) : null,
      chairmanName: str("chairmanName"),
      chairmanPhone: chPhone ? (normalizeNgPhone(chPhone) ?? chPhone.slice(0, 20)) : null,
      capacity: cap != null && Number.isFinite(cap) && cap > 0 ? Math.round(cap) : null,
      operatingHours: str("operatingHours") ?? str("hours"),
      facilities: parseFacilities(String(r.facilities ?? "")),
      notes: str("notes", 1000),
      active: !["inactive", "retired", "closed", "false", "0"].includes(status),
    },
  };
}

/** Platform-wide parks plus an operator's own parks, for trip and route pickers. */
export async function parksForOperator(tenantId: string) {
  return db.select().from(schema.parks).where(and(eq(schema.parks.active, true), or(isNull(schema.parks.tenantId), eq(schema.parks.tenantId, tenantId))));
}

export async function allActiveParks() {
  return db.select().from(schema.parks).where(eq(schema.parks.active, true));
}

export function parkKey(name: string, state?: string | null) {
  return `${name.trim().toLowerCase()}|${(state ?? "").trim().toLowerCase()}`;
}
