import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { tripTone } from "@/components/app/AppShell";

const walk = (d: string, out: string[] = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p, out); else out.push(p); } return out; };
const tsx = walk("src").filter((f) => f.endsWith(".tsx"));
const css = fs.readFileSync("src/app/globals.css", "utf8");
const read = (f: string) => fs.readFileSync(f, "utf8");

describe("role apps polish", () => {
  it("every btn-* and sc-ico tint-* class used in the UI is defined in globals.css", () => {
    const missing = new Set<string>();
    for (const f of tsx) for (const m of read(f).matchAll(/\b(btn-[a-z]+|tint-(?:mint|amber|alert|sky|violet|solid-alert))\b/g)) {
      if (!new RegExp(`\\.${m[1]}\\b`).test(css)) missing.add(`${m[1]} (${f})`);
    }
    expect([...missing]).toEqual([]);
  });

  it("keeps the hooks safety flows and tests rely on", () => {
    const want: [string, string[]][] = [
      ["src/app/driver/DriverApp.tsx", ["proximity-banner", "driver-panic", "driver-panic-countdown"]],
      ["src/app/app/passenger/PrivateLive.tsx", ["zone-warning", "zone-warning-ack", "private-checkin", "private-sos", "private-sos-confirm"]],
      ["src/app/ticket/[id]/Sos.tsx", ["ticket-sos"]],
      ["src/app/share/[token]/page.tsx", ["share-view"]],
      ["src/components/app/Scanner.tsx", ["scanner-camera"]],
    ];
    for (const [f, ids] of want) for (const id of ids) expect(read(f), `${f} ${id}`).toContain(`"${id}"`);
  });

  it("app screens use the shared shell and no screen text says demo", () => {
    for (const slug of ["driver", "passenger", "agent", "park", "agency", "ambulance"]) expect(read(`src/app/app/${slug}/page.tsx`)).toContain("<AppChrome");
    const files = tsx.filter((f) => /src\/(app\/(app|login|share|status|book|ticket|driver|my-travels)|components\/app)\//.test(f));
    const hits: string[] = [];
    for (const f of files) read(f).split("\n").forEach((l, i) => { for (const m of l.matchAll(/>([^<>{}]*)</g)) if (/\bdemo\b/i.test(m[1])) hits.push(`${f}:${i + 1}`); for (const m of l.matchAll(/"([^"]*)"/g)) if (/\bdemo\b/i.test(m[1]) && /\s/.test(m[1])) hits.push(`${f}:${i + 1}`); });
    expect(hits).toEqual([]);
  });

  it("labels trip states in plain words", () => {
    expect(tripTone("departed")).toEqual({ tone: "ok", label: "On the road" });
    expect(tripTone("needs_review").label).toBe("needs review");
  });
});

describe("manifest reveal is audited", () => {
  it("records each field reveal on the server", () => {
    const src = read("src/lib/manifestAccess.ts");
    expect(src).toContain("manifest_reveal");
    expect(src).toContain("manifest_reveal_denied");
    expect(read("src/components/manifest/RevealField.tsx")).toContain("passengerId");
  });
});

describe("private family shares hide the plate and phone", () => {
  it("omits plate, code and operator on a private trip, and never puts a phone on the live payload", () => {
    const live = read("src/lib/familyLinks.ts");
    expect(live).toContain("plate: isPrivate ? null");
    expect(live).toContain("code: isPrivate ? null");
    expect(live).toContain("operator: isPrivate ? null");
    expect(read("src/app/api/share/[token]/live/route.ts")).not.toMatch(/phone/i);
    const share = read("src/lib/privateTrips.ts");
    expect(share).toContain("plate: null, code: null, operator: null");
  });
});

describe("sc-out3 manifest and finance fixes", () => {
  it("has a visible sealed-PDF download and per-field Show/Hide reveal", () => {
    expect(read("src/components/manifest/SealedPdfLink.tsx")).toContain("View sealed manifest");
    expect(read("src/components/manifest/SealedPdfLink.tsx")).toContain("data-testid=\"sealed-view\"");
    expect(read("src/components/manifest/SealedPdfLink.tsx")).toContain("/manifest/sealed");
    expect(read("src/app/trips/[id]/manifest/page.tsx")).toContain("SealedPdfLink");
    expect(read("src/app/park/trips/[id]/page.tsx")).toContain("SealedPdfLink");
    const reveal = read("src/components/manifest/RevealField.tsx");
    expect(reveal).toContain("Show");
    expect(reveal).toContain("Hide");
    expect(reveal).toContain("aria-label");
    expect(read("src/app/park/trips/[id]/Boarding.tsx")).not.toContain("bg-ink text-sm font-semibold text-white");
    expect(read("src/app/park/trips/[id]/Boarding.tsx")).toContain("ManifestTable");
  });
  it("rebuilds a missing sealed PDF and keeps finance up if cash summary fails", () => {
    expect(read("src/lib/manifest.ts")).toContain("export async function ensureSealedPdf");
    expect(read("src/app/api/trips/[id]/manifest.pdf/route.ts")).toContain("ensureSealedPdf");
    expect(read("src/lib/cashDesk.ts")).toContain("gt(schema.trips.departedAt, since)");
    expect(read("src/lib/cashDesk.ts")).toContain("unrecordedCashSummarySafe");
    expect(read("src/app/finance/page.tsx")).toContain("unrecordedCashSummarySafe");
  });
});

describe("sealed manifest stays in the platform", () => {
  it("locks PDF GET and requires a reason to export", () => {
    const route = read("src/app/api/trips/[id]/manifest.pdf/route.ts");
    expect(route).toContain("export async function GET");
    expect(route).toContain("export async function POST");
    expect(route).toContain("canExportManifestPdf");
    expect(route).toContain("manifest_pdf_export");
    expect(route).toContain("watermark");
    expect(read("src/components/manifest/ExportPdfForm.tsx")).toContain("name=\"reason\"");
    expect(read("src/app/trips/[id]/manifest/sealed/page.tsx")).toContain("sc-sealed-mark");
    expect(read("src/app/globals.css")).toContain("@media print");
  });
});
