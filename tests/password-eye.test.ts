/** Every sign-in and change-password field has the show / hide eye. */
import { describe, it, expect } from "vitest";
import fs from "node:fs";

const read = (f: string) => fs.readFileSync(f, "utf8");

describe("password eye", () => {
  it("the shared control is accessible", () => {
    const c = read("src/components/PasswordInput.tsx");
    expect(c).toContain('aria-label={shown ? "Hide password" : "Show password"}');
    expect(c).toContain("aria-pressed={shown}");
    expect(c).toContain('type="button"');
  });
  it("login (and the app logins that reuse it) and the account password fields use it", () => {
    expect(read("src/app/login/LoginForm.tsx")).toContain("<PasswordInput");
    const a = read("src/app/account/page.tsx");
    expect(a.match(/<PasswordInput /g)?.length).toBeGreaterThanOrEqual(4);
    expect(a).not.toContain('type="password"');
  });
});

describe("replay and driving defaults", () => {
  it("the replay opens playing unless a moment was asked for", () => {
    expect(read("src/lib/client/replayStore.ts")).toContain("if (opts.play ?? opts.t == null) replay.play();");
  });
  it("both maps drive between updates", () => {
    expect(read("src/app/control/ControlRoom.tsx")).toMatch(/<MapView [^>]*glide/);
    expect(read("src/components/live/LiveHome.tsx")).toContain("> 0.35");
    expect(read("src/components/MapView.tsx")).toContain('document.visibilityState !== "visible"');
  });
});
