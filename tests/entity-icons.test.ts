import { describe, expect, it } from "vitest";
import { AMBULANCE_ICON_ID, PRIVATE_COLOR, PRIVATE_ICON_ID, mapVehicleIconId, mapVehicleLabel } from "@/components/live/icons";
import { ENTITY_ICON, entityImageId, isEntityIconKind } from "@/lib/map/entityIcons";

describe("map vehicle icons and labels", () => {
  it("gives every private trip the blue car icon and a masked map label", () => {
    expect(mapVehicleIconId({ private: true, kind: "car", status: "on_route" })).toBe(PRIVATE_ICON_ID);
    expect(mapVehicleIconId({ private: true, kind: "bus", status: "boarding", state: "ok" })).toBe(PRIVATE_ICON_ID);
    expect(mapVehicleLabel({ private: true, plate: "LSD-284-KT", code: "SC-99" })).toBe("Private trip");
    expect(mapVehicleLabel({ private: true, plate: "Private car" })).toBe("Private trip");
    expect(PRIVATE_COLOR.toLowerCase()).toBe("#4ea8ff");
  });

  it("keeps operator vehicles on their status-coloured kind icon, and ambulances on the ambulance sprite", () => {
    expect(mapVehicleIconId({ kind: "bus", status: "on_route" })).toBe("veh-bus-on_route");
    expect(mapVehicleIconId({ kind: "coach", state: "alert", status: "on_route" })).toBe("veh-coach-alert");
    expect(mapVehicleIconId({ kind: "ambulance", status: "on_route" })).toBe(AMBULANCE_ICON_ID);
    expect(mapVehicleLabel({ plate: "RSH-482-XA", code: "SC-X8WFJ" })).toBe("SC-X8WFJ");
  });
});

describe("entity pins", () => {
  it("names a pin for each converted kind, with per-colour advisory ids", () => {
    for (const k of Object.keys(ENTITY_ICON)) {
      expect(isEntityIconKind(k)).toBe(true);
      expect(entityImageId(k as "incident")).toBe(`sc-ent-${k}`);
    }
    expect(entityImageId("advisory", "#F59E3B")).toBe("sc-ent-adv-F59E3B");
    expect(isEntityIconKind("me")).toBe(false);
  });
});
