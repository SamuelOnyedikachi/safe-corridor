import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { THEME_TOGGLE_KEY } from "@/lib/client/mapStyle";

const read = (p: string) => readFileSync(p, "utf8");

describe("Day/Night shortcut", () => {
  it("uses a free letter (S): T and N are already map tools", () => {
    expect(THEME_TOGGLE_KEY).toBe("s");
    const tools = read("src/components/map/MapToolkit.tsx");
    const keys = [...tools.matchAll(/key: "([A-Z])"/g)].map((m) => m[1]!);
    expect(keys).toEqual(expect.arrayContaining(["T", "N", "D", "V", "L", "C", "P", "F", "M", "A", "Q"]));
    expect(keys).not.toContain("S");
  });

  it("is mounted from the root layout on every page and uses the existing theme toggle", () => {
    const overlays = read("src/components/global/GlobalOverlays.tsx");
    expect(overlays).toContain("ThemeHotkey");
    const hotkey = read("src/components/global/ThemeHotkey.tsx");
    expect(hotkey).toMatch(/THEME_TOGGLE_KEY/);
    expect(hotkey).toMatch(/toggleDayNight/);
    expect(hotkey).toMatch(/isTypingTarget/);
    expect(hotkey).toMatch(/ctrlKey/);
    expect(hotkey).toMatch(/metaKey/);
    expect(hotkey).toMatch(/altKey/);
    const style = read("src/lib/client/mapStyle.ts");
    expect(style).toMatch(/export function toggleDayNight/);
    expect(style).toMatch(/setMapStyle\(state\.style === "dark" \? "light" : "dark"\)/);
  });

  it("is listed in the map dock, appearance, and the docs", () => {
    expect(read("src/components/live/Panels.tsx")).toMatch(/THEME_TOGGLE_KEY/);
    expect(read("src/app/account/Appearance.tsx")).toMatch(/THEME_TOGGLE_KEY/);
    expect(read("docs/site/getting-started.md")).toMatch(/press \*\*S\*\*/i);
    expect(read("docs/site/live-map.md")).toMatch(/## Keyboard shortcuts/);
    expect(read("docs/site/live-map.md")).toMatch(/\*\*S\*\*/);
    expect(read("docs/site/apps.md")).toMatch(/Press \*\*S\*\*/);
  });
});
