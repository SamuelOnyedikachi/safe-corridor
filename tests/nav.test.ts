import { describe, expect, it } from "vitest";
import type { Viewer } from "@/lib/auth";
import { allowedPages, navFor, navItemIsActive } from "@/lib/nav";

type M = Viewer["memberships"][number];
const mem = (role: string, tenantId = "T", over: Partial<M> = {}): M =>
  ({ role, tenantId, tenantName: "x", tenantType: "company", ...over }) as unknown as M;
const viewer = (memberships: M[] = [], over: Partial<Viewer> = {}): Viewer =>
  ({ user: { id: "u", accountType: "staff", displayName: "T" }, isSuperAdmin: false, memberships, ...over }) as unknown as Viewer;

const ids = (v: Viewer) => navFor(v).groups.map((g) => g.id);
const hrefs = (v: Viewer, id: string) => navFor(v).groups.find((g) => g.id === id)?.items.map((i) => i.href) ?? [];
const def = (v: Viewer, id: string) => navFor(v).groups.find((g) => g.id === id)?.href;

describe("staff nav groups", () => {
  it("is at most five named groups and keeps every page the viewer may open", () => {
    const v = viewer([], { isSuperAdmin: true });
    const { groups } = navFor(v);
    expect(groups.map((g) => g.id)).toEqual(["maps", "operations", "fleet", "safety", "admin"]);
    const listed = groups.flatMap((g) => g.items.map((i) => i.href));
    expect(new Set(listed).size).toBe(listed.length);
    const allowed = allowedPages(v).map((p) => p.href);
    for (const h of listed) expect(allowed).toContain(h);
    expect(allowed).toContain("/account");
    expect(allowed).toContain("/control/search");
  });

  it("uses the agreed default, or the first visible item when that default is hidden", () => {
    const sup = viewer([], { isSuperAdmin: true });
    expect(def(sup, "maps")).toBe("/");
    expect(def(sup, "operations")).toBe("/dashboard");
    expect(def(sup, "fleet")).toBe("/console");
    expect(def(sup, "safety")).toBe("/admin/corridors");
    expect(def(sup, "admin")).toBe("/admin/orgs");
    const clerk = viewer([mem("park_clerk")]);
    expect(def(clerk, "operations")).toBe("/departures");
    expect(def(clerk, "fleet")).toBe("/passengers");
    const central = viewer([mem("central_operator")]);
    expect(def(central, "admin")).toBe("/reports");
    expect(def(central, "fleet")).toBe("/admin/parks");
  });

  it("hides empty groups and leaves a single visible item as its own page link", () => {
    const clerk = viewer([mem("park_clerk")]);
    expect(ids(clerk)).toEqual(["maps", "operations", "fleet"]);
    expect(hrefs(clerk, "maps")).toEqual(["/"]);
    expect(navFor(clerk).groups.find((g) => g.id === "maps")!.items).toHaveLength(1);
    expect(hrefs(clerk, "operations")).toEqual(["/departures", "/park"]);
    expect(hrefs(clerk, "fleet")).toEqual(["/passengers", "/admin/import", "/admin/schedules"]);

    const corridor = viewer([mem("corridor_admin")]);
    expect(ids(corridor)).toEqual(["maps", "safety"]);
    expect(hrefs(corridor, "maps")).toEqual(["/"]);
    expect(hrefs(corridor, "safety")).toEqual(["/admin/corridors", "/admin/geofences", "/admin/landmarks", "/admin/landmarks/review"]);

    const finance = viewer([mem("finance")]);
    expect(ids(finance)).toEqual(["maps", "operations"]);
    expect(hrefs(finance, "operations")).toEqual(["/finance"]);
  });

  it("does not mark Control room current on Convoys", () => {
    const hrefs = ["/", "/control", "/control/convoys"];
    expect(navItemIsActive("/control/convoys", "/control", hrefs)).toBe(false);
    expect(navItemIsActive("/control/convoys", "/control/convoys", hrefs)).toBe(true);
    expect(navItemIsActive("/control/search", "/control", hrefs)).toBe(true);
    expect(navItemIsActive("/", "/", hrefs)).toBe(true);
    expect(navItemIsActive("/control", "/", hrefs)).toBe(false);
  });

  it("shows convoys only for the central room, the super admin, and government operators", () => {
    expect(hrefs(viewer([], { isSuperAdmin: true }), "maps")).toContain("/control/convoys");
    expect(hrefs(viewer([mem("central_operator")]), "maps")).toContain("/control/convoys");
    expect(hrefs(viewer([mem("owner_admin", "G", { groupKind: "government" })]), "maps")).toContain("/control/convoys");
    expect(hrefs(viewer([mem("owner_admin")]), "maps")).not.toContain("/control/convoys");
    expect(hrefs(viewer([mem("control_operator")]), "maps")).not.toContain("/control/convoys");
  });
});
