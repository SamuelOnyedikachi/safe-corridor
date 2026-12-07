import type { PassengerChecks } from "@/db/schema";
import { LEVELS, ID_TYPES, type IdType } from "./verification";
import { schema } from "@/db";
import { maskPassengerRow } from "./manifestAccess";

/** One verification level as the manifest's Verified column shows it: an icon, on or off, with its hover details. */
export type LevelBadge = { code: "L1" | "L2" | "L3"; on: boolean; title: string; detail: string; when: string | null; source: string | null; status: string | null };

/** A manifest row with every personal field masked; the client reveals whole rows through the audited reveal API. */
export type ManifestRowView = {
  id: string; seatNo: number | string; ageBand: string | null; guardianSeat: number | string | null; nokRelationship: string | null; boarding: string;
  hasPhone: boolean; hasNin: boolean;
  masked: { name: string; phone: string; nin: string; nokName: string; nokPhone: string };
  levels: LevelBadge[];
  /** Checks that are not a level (photo ID seen, phone given), shown in the row's hover on L1. */
  extras: string[];
};

const wat = (iso: string | undefined | null) => {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.toLocaleString("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })} WAT`;
};

export function levelBadges(c: PassengerChecks, level: number): LevelBadge[] {
  const meta = (n: 1 | 2 | 3) => LEVELS[n];
  // A level with no recorded check (older rows) still counts when it is the passenger's stored level.
  const nin = c.nin;
  return [
    { code: "L1", on: !!c.nokCall || (level === 1 && !c.nokCall && !c.phoneOtp && !nin), title: meta(1).label, detail: meta(1).detail, when: wat(c.nokCall?.at), source: c.nokCall ? "Call by the booking clerk" : null, status: null },
    { code: "L2", on: !!c.phoneOtp || (level === 2 && !c.phoneOtp), title: meta(2).label, detail: meta(2).detail, when: wat(c.phoneOtp?.at), source: c.phoneOtp ? "One-time code sent to the passenger phone" : null, status: null },
    { code: "L3", on: nin?.status === "verified" || (level === 3 && !nin), title: meta(3).label, detail: meta(3).detail, when: wat(nin?.at), source: nin?.provider ? `Provider: ${nin.provider}` : null, status: nin && nin.status !== "verified" ? `Last check: ${nin.status.replace("_", " ")}` : null },
  ];
}

export function manifestRowView(p: typeof schema.passengers.$inferSelect): ManifestRowView {
  const c = p.checks ?? {};
  const extras: string[] = [];
  if (c.phonePresent) extras.push("Phone given");
  if (c.photoId) extras.push(`Photo ID seen: ${ID_TYPES[c.photoId.type as IdType] ?? c.photoId.type}`);
  if (p.ninEnc && !c.nin) extras.push("NIN recorded, not checked");
  return {
    id: p.id, seatNo: p.seatNo, ageBand: p.ageBand ?? null, guardianSeat: p.guardianSeat ?? null, nokRelationship: p.nokRelationship ?? null,
    boarding: p.boardingStatus.replace("_", " "), hasPhone: !!p.phoneEnc, hasNin: !!p.ninEnc,
    masked: (({ name, phone, nin, nokName, nokPhone }) => ({ name, phone, nin, nokName, nokPhone }))(maskPassengerRow(p)), levels: levelBadges(c, p.verificationLevel), extras,
  };
}
