import { describe, expect, it } from "vitest";
import { ingestProblems, providerWarnings, readiness, smsProblems } from "@/lib/ready";
import { providerProblems } from "@/lib/payments";
import { ninProblems } from "@/lib/nin";
import { formatUssdStatus, ussdAuthorized } from "@/lib/ussd";
import { ninProvider } from "@/lib/nin";
import { parseTabular } from "@/lib/import/parse";
import ExcelJS from "exceljs";

describe("provider readiness", () => {
  it("flags missing payment, SMS, NIN and ingest settings", () => {
    expect(providerProblems({ PAYMENT_PROVIDER: "monnify" }).join(" ")).toMatch(/MONNIFY_API_KEY/);
    expect(providerProblems({ PAYMENT_PROVIDER: "paystack" }).join(" ")).toMatch(/PAYSTACK_SECRET_KEY/);
    expect(providerProblems({ PAYMENT_PROVIDER: "mock" })).toEqual([]);
    expect(smsProblems({ SMS_DRIVER: "termii" }).join(" ")).toMatch(/TERMII_API_KEY/);
    expect(smsProblems({ SMS_DRIVER: "log" })).toEqual([]);
    expect(ninProblems({ NIN_PROVIDER: "prembly" }).join(" ")).toMatch(/PREMBLY_API_KEY/);
    expect(ninProblems({ NIN_PROVIDER: "dojah", DOJAH_API_KEY: "k" }).join(" ")).toMatch(/DOJAH_APP_ID/);
    expect(ingestProblems({ INGEST_SHARED_SECRET: "short" }).join(" ")).toMatch(/16/);
    expect(ingestProblems({ INGEST_SHARED_SECRET: "sixteen-chars-ok" })).toEqual([]);
  });

  it("warns when a production APP_URL still points at the Monnify sandbox", () => {
    const w = providerWarnings({
      APP_URL: "https://sc.collab.name.ng", PAYMENT_PROVIDER: "monnify",
      MONNIFY_API_KEY: "k", MONNIFY_SECRET_KEY: "s", MONNIFY_CONTRACT_CODE: "c",
      MONNIFY_BASE_URL: "https://sandbox.monnify.com",
    });
    expect(w.join(" ")).toMatch(/sandbox/);
  });

  it("summarises readiness without throwing", () => {
    const r = readiness({ INGEST_SHARED_SECRET: "sixteen-chars-ok", PAYMENT_PROVIDER: "mock", SMS_DRIVER: "log", NIN_PROVIDER: "none" });
    expect(r.ok).toBe(true);
    expect(r.lines.join(" ")).toMatch(/payments=mock/);
  });
});

describe("USSD helpers", () => {
  it("allows all requests when no callback secret is set, and checks token otherwise", () => {
    const req = new Request("https://sc.collab.name.ng/api/ussd");
    expect(ussdAuthorized(req, {})).toBe(true);
    expect(ussdAuthorized(req, { USSD_CALLBACK_SECRET: "s3cret" })).toBe(false);
    expect(ussdAuthorized(new Request("https://sc.collab.name.ng/api/ussd?token=s3cret"), { USSD_CALLBACK_SECRET: "s3cret" })).toBe(true);
    expect(ussdAuthorized(new Request("https://sc.collab.name.ng/api/ussd", { headers: { "x-ussd-token": "s3cret" } }), { USSD_CALLBACK_SECRET: "s3cret" })).toBe(true);
  });

  it("formats the delayed public status and never invents a live position", () => {
    expect(formatUssdStatus(null, "SC-ABCDE")).toMatch(/not found/);
    expect(formatUssdStatus({
      headline: "Departed Port Harcourt", detail: "Position shown 30 minutes after departure", eta: "4:00–5:00 PM",
    }, "SC-ABCDE")).toBe("END Departed Port Harcourt. Position shown 30 minutes after departure. Arrival window 4:00–5:00 PM.");
  });
});

describe("NIN providers", () => {
  it("mock provider is deterministic and does not call the network", async () => {
    const p = ninProvider({ NIN_PROVIDER: "mock" });
    expect(await p.verify("12345678900", "Ada")).toMatchObject({ status: "not_found", provider: "mock" });
    expect(await p.verify("12345678909", "Ada")).toMatchObject({ status: "mismatch", provider: "mock" });
    expect(await p.verify("12345678901", "Ada")).toMatchObject({ status: "verified", provider: "mock" });
  });

  it("prembly and dojah stay unavailable when keys are missing", async () => {
    expect(await ninProvider({ NIN_PROVIDER: "prembly" }).verify("12345678901", "Ada")).toMatchObject({ status: "unavailable", provider: "prembly" });
    expect(await ninProvider({ NIN_PROVIDER: "dojah" }).verify("12345678901", "Ada")).toMatchObject({ status: "unavailable", provider: "dojah" });
  });
});

describe("Excel import", () => {
  it("reads an .xlsx workbook with exceljs", async () => {
    const wb = new ExcelJS.Workbook();
    const sh = wb.addWorksheet("parks");
    sh.addRow(["name", "state"]);
    sh.addRow(["Garrison Motor Park", "Rivers"]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const { headers, rows } = await parseTabular(buf, "parks.xlsx");
    expect(headers).toContain("name");
    expect(rows[0]).toMatchObject({ name: "Garrison Motor Park", state: "Rivers" });
  });

  it("rejects old .xls files with a clear error", async () => {
    await expect(parseTabular(Buffer.from("x"), "fleet.xls")).rejects.toThrow(/xlsx or CSV/i);
  });
});
