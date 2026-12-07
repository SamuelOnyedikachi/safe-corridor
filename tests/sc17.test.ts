import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { starName } from "@/lib/manifestPii";
import { familyFrame } from "@/lib/familyStream";
import { nokNameFor } from "@/seed/nok-names";

const read = (p: string) => readFileSync(p, "utf8");

describe("sc-out17", () => {
  it("hides a name after the first written name", () => {
    expect(starName("Chinedu Okafor Eze")).toBe("Chinedu ***");
    expect(starName("Ada Okafor")).not.toContain("Okafor");
    expect(starName("Madonna")).toContain("***");
    expect(starName("")).toBe("****");
  });
  it("the family frame carries only this vehicle's fields", () => {
    const f = familyFrame({ first: "Ada", status: "on_the_way", lon: 3.4, lat: 6.5, plate: "ABC-123", private: true, phone: "2348000000000", notes: [{ body: "x" }], operator: "Acme", code: "T1", path: [[1, 2]] });
    expect(Object.keys(f)).not.toContain("phone");
    expect(Object.keys(f)).not.toContain("notes");
    expect(Object.keys(f)).not.toContain("operator");
    expect(f.plate).toBeNull();
    expect(JSON.stringify(f)).not.toContain("2348000000000");
  });
  it("seed next-of-kin names are full names", () => {
    for (const n of ["Ada Okafor", "Ifeanyi Ugwu", "Oluwaseun Afolabi"]) expect(nokNameFor(n)).toMatch(/^\S+ \S+$/);
  });
  it("the stream route is scoped and carries no phone text", () => {
    const r = read("src/app/api/share/[token]/stream/route.ts");
    expect(r).not.toMatch(/phone/i);
    expect(r).toContain("familyLiveView");
    expect(r).toContain("ended");
  });
  it("the manifest has Show all / Hide all text, a per-row Show/Hide and three level icons", () => {
    const t = read("src/components/manifest/ManifestTable.tsx");
    expect(t).toContain("Show all");
    expect(t).toContain("Hide all");
    expect(t).not.toContain("EyeOff");
    expect(t).toContain("reveal-row");
    expect(t).toContain("Hide");
    expect(t).toContain("Show");
    for (const l of ["L1", "L2", "L3"]) expect(t).toContain(l);
    expect(read("src/app/trips/[id]/manifest/page.tsx")).toContain("ClipboardList");
    expect(read("src/app/trips/[id]/manifest/sealed/page.tsx")).toContain("ClipboardList");
    expect(read("src/app/park/trips/[id]/Boarding.tsx")).toContain("ManifestTable");
  });
  it("the map controls include a compass and the staff header is sticky", () => {
    expect(read("src/components/live/Panels.tsx")).toContain("export function Compass");
    expect(read("src/components/StaffHeader.tsx")).toContain("sticky top-0");
    expect(read("src/components/live/Panels.tsx")).toContain("MapSearchLane");
  });
});
