import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { toolbarShift } from "@/lib/toolbarShift";
import { NavIcon } from "@/components/nav/Icon";
import { iconForPage, iconForTitle } from "@/components/admin/heading";
import { NAV_META } from "@/lib/nav";

describe("monochrome icons", () => {
  it("renders inactive icons without a colour tone and active ones flagged green", () => {
    const off = renderToStaticMarkup(createElement(NavIcon, { name: "Map" }));
    const on = renderToStaticMarkup(createElement(NavIcon, { name: "Map", active: true }));
    expect(off).not.toMatch(/tone-|data-on/);
    expect(on).toContain('data-on="true"');
  });
  it("css gives every tone the neutral look and only the active state the green", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/\.tone-mute, \.tone-sky, \.tone-amber, \.tone-alert, \.tone-violet \{[^}]*currentColor/);
    expect(css).toMatch(/\.tone-mint, \.sc-ico\[data-on="true"\] \{[^}]*--color-mint/);
  });
  it("every page in the brief gets a heading icon from the nav, and card titles resolve to an icon", () => {
    for (const h of ["/dashboard", "/departures", "/finance", "/console", "/admin/parks", "/passengers", "/admin/import", "/admin/orgs", "/admin/staff", "/admin/corridors", "/admin/landmarks", "/admin/schedules", "/reports", "/admin/settings", "/admin/audit", "/admin/duplicates", "/admin/ai", "/account"])
      expect(NAV_META[h]?.icon, h).toBeTruthy();
    expect(iconForPage(undefined, "My account")).toBe(NAV_META["/account"]!.icon);
    expect(iconForTitle("Appearance")).toBe("Palette");
    expect(iconForTitle("Something new")).toBe("FileText");
  });
});

describe("draw toolbar follows the widgets", () => {
  const box = { left: 12, right: 312, top: 70, bottom: 400 };
  it("starts where an overlapping widget panel ends, with a gap", () => {
    expect(toolbarShift({ widgets: [box], bar: { top: 70, bottom: 420 }, containerWidth: 1440 })).toBe(312);
  });
  it("tracks the widget width", () => {
    expect(toolbarShift({ widgets: [{ ...box, right: 252 }], bar: { top: 70, bottom: 420 }, containerWidth: 1440 })).toBe(252);
  });
  it("returns to the edge when widgets are off, hidden or elsewhere", () => {
    expect(toolbarShift({ widgets: [], bar: { top: 70, bottom: 420 }, containerWidth: 1440 })).toBe(0);
    expect(toolbarShift({ widgets: [{ ...box, right: box.left }], bar: { top: 70, bottom: 420 }, containerWidth: 1440 })).toBe(0);
    expect(toolbarShift({ widgets: [{ left: 12, right: 200, top: 500, bottom: 600 }], bar: { top: 70, bottom: 420 }, containerWidth: 1440 })).toBe(0);
  });
  it("stays at the edge when there is no room beside the widgets (phones, open tool panel)", () => {
    expect(toolbarShift({ widgets: [box], bar: { top: 70, bottom: 420 }, containerWidth: 360 })).toBe(0);
    expect(toolbarShift({ widgets: [box], bar: { top: 70, bottom: 420 }, containerWidth: 600, barWidth: 340 })).toBe(0);
  });
});
