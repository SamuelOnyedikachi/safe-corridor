import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { canGoBack, recordVisit, safeFallback } from "@/lib/client/navHistory";

const read = (p: string) => readFileSync(p, "utf8");

describe("safeFallback", () => {
  it("accepts same-origin paths and rejects anything that would leave the site", () => {
    expect(safeFallback("/trips/abc/manifest")).toBe("/trips/abc/manifest");
    expect(safeFallback("/control?tab=trips")).toBe("/control?tab=trips");
    expect(safeFallback("https://evil.example/")).toBe("/");
    expect(safeFallback("//evil.example")).toBe("/");
    expect(safeFallback("javascript:alert(1)")).toBe("/");
    expect(safeFallback("")).toBe("/");
  });
});

describe("in-app history", () => {
  it("only allows back after a second in-app visit, and trims the stack on return", () => {
    const store: Record<string, string> = {};
    const mem = {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => { store[k] = v; },
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).sessionStorage = mem;
    recordVisit("/control");
    expect(canGoBack()).toBe(false);
    recordVisit("/trips/1");
    expect(canGoBack()).toBe(true);
    recordVisit("/trips/1/manifest");
    expect(canGoBack()).toBe(true);
    recordVisit("/trips/1");
    expect(canGoBack()).toBe(true);
    recordVisit("/control");
    expect(canGoBack()).toBe(false);
  });
});

describe("BackButton coverage", () => {
  it("is a shared component used on detail and sub pages, not on top-level nav shells only", () => {
    const btn = read("src/components/ui/BackButton.tsx");
    expect(btn).toMatch(/router\.back\(\)/);
    expect(btn).toMatch(/canGoBack/);
    expect(btn).toMatch(/safeFallback/);
    expect(btn).toMatch(/ChevronLeft/);
    const heading = read("src/components/admin/heading.tsx");
    expect(heading).toMatch(/back && <BackButton/);
    const files: Record<string, string> = {
      "src/app/trips/[id]/page.tsx": "fallback: \"/control\"",
      "src/app/trips/[id]/manifest/page.tsx": "BackButton",
      "src/app/trips/[id]/manifest/sealed/page.tsx": "BackButton",
      "src/app/park/trips/[id]/page.tsx": "BackButton",
      "src/app/incidents/[id]/page.tsx": "BackButton",
      "src/app/docs/[slug]/page.tsx": 'fallback="/docs"',
      "src/app/admin/orgs/[id]/page.tsx": "Organisations",
      "src/app/admin/geofences/[id]/page.tsx": "Geofences",
      "src/app/drill/[kind]/page.tsx": "homeFor(v)",
      "src/app/control/search/page.tsx": "Control room",
      "src/app/control/reports/page.tsx": "Control room",
      "src/app/admin/corridors/suggestions/page.tsx": "Risk zones",
      "src/app/book/[tripId]/page.tsx": "All departures",
      "src/components/app/AppShell.tsx": "BackButton",
      "src/components/global/GlobalOverlays.tsx": "NavRestore",
    };
    for (const [f, needle] of Object.entries(files)) {
      expect(read(f), f).toContain(needle);
    }
    // Top-level nav pages should not gain an automatic back.
    expect(read("src/app/control/page.tsx")).not.toMatch(/BackButton|back=\{\{/);
    expect(read("src/app/dashboard/page.tsx")).not.toMatch(/BackButton|back=\{\{/);
    expect(read("src/app/docs/page.tsx")).not.toMatch(/BackButton/);
  });

  it("restores scroll from sessionStorage and keeps list page in the URL, with a short client router cache", () => {
    expect(read("src/components/global/NavRestore.tsx")).toMatch(/pathname \+ search/);
    expect(read("src/lib/client/navHistory.ts")).toMatch(/sc.scroll:/);
    expect(read("next.config.ts")).toMatch(/staleTimes/);
    expect(read("src/components/ui/Pagination.tsx")).toMatch(/router\.push\(hrefFor/);
    expect(read("src/components/manifest/ManifestTable.tsx")).toMatch(/sc\.manifest\.visible/);
  });
});
