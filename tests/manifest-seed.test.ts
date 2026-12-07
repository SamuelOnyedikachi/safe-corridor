import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { seatsFilled } from "@/lib/demo/fillManifests";
import { isPlaceholderNok } from "@/seed/nok-names";

const read = (p: string) => readFileSync(p, "utf8");

describe("demo manifest fill and next-of-kin placeholders", () => {
  it("fills 60–100% of seats, deterministically", () => {
    const n = seatsFilled("trip-a", 18);
    expect(n).toBeGreaterThanOrEqual(Math.round(18 * 0.6));
    expect(n).toBeLessThanOrEqual(18);
    expect(seatsFilled("trip-a", 18)).toBe(n);
  });
  it("detects leftover next-of-kin placeholders", () => {
    expect(isPlaceholderNok("Next of kin of Okafor")).toBe(true);
    expect(isPlaceholderNok("Next of kin of 2")).toBe(true);
    expect(isPlaceholderNok("Next of kin on file")).toBe(true);
    expect(isPlaceholderNok("Folake Afolabi")).toBe(false);
    expect(isPlaceholderNok("Chidinma Okeke")).toBe(false);
  });
  it("the boot seed and the simulator call the fill", () => {
    expect(read("src/seed/index.ts")).toContain("seedDemoManifests");
    expect(read("src/instrumentation.ts")).toContain("seedDemoManifests");
    expect(read("src/lib/demo/index.ts")).toContain("fillEmptyDemoManifests");
  });
});

describe("passenger profile overlay", () => {
  it("opens as a themed modal and does not render raw phones", () => {
    const modal = read("src/components/directory/PassengerProfileModal.tsx");
    expect(modal).toContain("role=\"dialog\"");
    expect(modal).toContain("backdrop-blur-sm");
    expect(modal).toContain("aria-modal");
    const page = read("src/app/passengers/page.tsx");
    expect(page).toContain("PassengerProfileModal");
    expect(page).toContain("profile.p.phone");
    expect(page).toContain("profile.p.nokPhone");
    expect(page).not.toContain("phoneMasked");
    expect(read("src/components/manifest/ManifestTable.tsx")).not.toContain("EyeOff");
    expect(read("src/app/park/trips/[id]/Boarding.tsx")).toContain("ManifestTable");
  });
});
