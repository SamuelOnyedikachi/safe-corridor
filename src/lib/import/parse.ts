import { Buffer } from "node:buffer";

/** Lowercase, strip punctuation, so "State Name", "stateName" and "state_name" all become "statename". */
export function normHeader(h: string) {
  return h.replace(/^\uFEFF/, "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/** Canonical field name from a CSV header, including Hercules aliases. */
export const HEADER_ALIASES: Record<string, string> = {
  name: "name", parkname: "name", park: "name",
  statename: "state", state: "state",
  lganame: "lga", lga: "lga",
  address: "address",
  zone: "zone",
  lat: "lat", latitude: "lat",
  lng: "lon", lon: "lon", longitude: "lon",
  managingunion: "managingUnion", union: "managingUnion",
  status: "status",
  parkmanagername: "managerName", managername: "managerName",
  parkmanagerphone: "managerPhone", managerphone: "managerPhone",
  chairmanname: "chairmanName",
  chairmanphone: "chairmanPhone",
  capacity: "capacity", seats: "seats",
  operatinghours: "operatingHours", hours: "operatingHours",
  notes: "notes", facilities: "facilities",
  radiusm: "radiusM", radius: "radiusM",
  rcnumber: "cacNumber", cacnumber: "cacNumber", cac: "cacNumber",
  frscpermit: "frscPermit",
  contactphone: "phone", phone: "phone",
  contactemail: "email", email: "email",
  operatorname: "operator", operator: "operator", organisation: "operator", organization: "operator",
  plate: "plate",
  makemodel: "model", model: "model",
  color: "color", colour: "color",
  year: "year",
  chassisno: "chassis", chassis: "chassis",
  trackerdeviceid: "imei", imei: "imei", trackerid: "imei",
  insuranceexpiry: "insuranceExpires", insuranceexpires: "insuranceExpires",
  roadworthinessexpiry: "roadworthinessExpires", roadworthinessexpires: "roadworthinessExpires",
  firstname: "firstName", lastname: "lastName", displayname: "displayName",
  licenseno: "licenseNo", licenceno: "licenseNo", license: "licenseNo",
  licenseexpiry: "licenseExpires", licenceexpiry: "licenseExpires", licenseexpires: "licenseExpires",
  bloodgroup: "bloodGroup",
  nin: "nin",
  nokname: "nokName", nokphone: "nokPhone",
  username: "username", role: "role",
  originpark: "origin", origin: "origin", routeorigin: "routeOrigin",
  destinationpark: "destination", destpark: "destination", destination: "destination", routedestination: "routeDestination",
  distancekm: "distanceKm",
  durationmin: "expectedMinutes", expectedminutes: "expectedMinutes", traveltime: "expectedMinutes", traveltimemin: "travelTimeMin",
  fare: "fareNaira", farenaira: "fareNaira", farekobo: "fareKobo", farefromorigin: "fareFromOrigin",
  sequence: "sequence", seq: "sequence",
  distfromoriginkm: "distFromOriginKm",
  tenant: "operator", slug: "slug",
  type: "type",
  tripcode: "tripCode", trip: "tripCode", seat: "seat", seatno: "seat", nokrelationship: "nokRelationship", relationship: "nokRelationship",
  ageband: "ageBand", paymentmethod: "paymentMethod", consent: "consent",
  days: "days", departtime: "departTime", validfrom: "validFrom", validto: "validTo",
};

export function canonicalHeader(h: string): string {
  return HEADER_ALIASES[normHeader(h)] ?? normHeader(h);
}

export function parseCsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const src = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines: string[][] = [];
  let i = 0, field = "", row: string[] = [], inQ = false;
  const pushField = () => { row.push(field); field = ""; };
  const pushRow = () => { if (row.some((c) => c.trim())) lines.push(row); row = []; };
  while (i < src.length) {
    const c = src[i]!;
    if (inQ) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQ = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"') { inQ = true; i++; continue; }
    if (c === ",") { pushField(); i++; continue; }
    if (c === "\n") { pushField(); pushRow(); i++; continue; }
    field += c; i++;
  }
  if (field.length || row.length) { pushField(); pushRow(); }
  if (!lines.length) return { headers: [], rows: [] };
  const headers = lines[0]!.map(canonicalHeader);
  const rows = lines.slice(1).map((cols) => {
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => { if (h) rec[h] = (cols[idx] ?? "").trim(); });
    return rec;
  });
  return { headers, rows };
}


/** Cell display text for ExcelJS (handles rich text, formulas, dates and hyperlinks). */
function cellText(value: unknown): string {
  if (value == null) return "";
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 10);
  if (typeof value !== "object") return String(value);
  const v = value as { text?: unknown; result?: unknown; richText?: { text?: string }[]; hyperlink?: string };
  if (Array.isArray(v.richText)) return v.richText.map((p) => p.text ?? "").join("");
  if (v.result != null) return cellText(v.result);
  if (v.text != null) return String(v.text);
  if (v.hyperlink) return v.hyperlink;
  return "";
}

async function parseXlsx(buf: Buffer | Uint8Array): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  // exceljs typings ship a Buffer that does not match @types/node 24.
  await wb.xlsx.load(Buffer.from(buf) as never);
  const sheet = wb.worksheets[0];
  if (!sheet) return { headers: [], rows: [] };
  const raw: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const vals: string[] = [];
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      while (vals.length < col - 1) vals.push("");
      vals.push(cellText(cell.value));
    });
    raw.push(vals);
  });
  if (!raw.length) return { headers: [], rows: [] };
  const headers = (raw[0] ?? []).map((h) => canonicalHeader(String(h)));
  const rows = raw.slice(1).filter((r) => r.some((c) => String(c ?? "").trim())).map((cols) => {
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => { if (h) rec[h] = String(cols[idx] ?? "").trim(); });
    return rec;
  });
  return { headers, rows };
}

export async function parseTabular(buf: Buffer | Uint8Array, filename: string): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  const name = filename.toLowerCase();
  if (name.endsWith(".xls") && !name.endsWith(".xlsx")) {
    throw new Error("Old .xls files are not supported. Save the sheet as .xlsx or CSV and upload again.");
  }
  if (name.endsWith(".xlsx")) {
    return parseXlsx(buf);
  }
  const text = Buffer.from(buf).toString("utf8");
  return parseCsv(text);
}

export function toCsv(headers: string[], rows: (string | number | null | undefined)[][]): string {
  const cell = (v: unknown) => {
    const s = v == null ? "" : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers, ...rows].map((r) => r.map(cell).join(",")).join("\n") + "\n";
}

export function get(row: Record<string, string>, ...keys: string[]): string {
  for (const k of keys) {
    const v = row[k] ?? row[canonicalHeader(k)];
    if (v != null && String(v).trim() !== "") return String(v).trim();
  }
  return "";
}
