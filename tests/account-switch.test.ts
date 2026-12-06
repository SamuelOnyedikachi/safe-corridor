import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";
import { parseLoginBatch, splitEscaped, isBatchIdentifier } from "@/lib/multiLogin";
import { MAX_DEVICE_ACCOUNTS, afterTwoFaSuccess, nextActiveAfterSignOut, signedInNotice, slotsLeft } from "@/lib/deviceState";
import { classifyLoginId, identRateKey, normalizeEmail } from "@/lib/loginIdent";
import { allow, clearLimit } from "@/lib/rateLimit";
import { toE164Ng, looksLikeNgPhone, normalizeNgPhone } from "@/lib/phone";

describe("comma parsing (internal batch sign-in)", () => {
  it("splits and trims identifiers", () => {
    expect(splitEscaped("user1, user2, user3")).toEqual(["user1", "user2", "user3"]);
  });
  it("treats \\, as a literal comma", () => {
    expect(splitEscaped("user\\,name, other")).toEqual(["user,name", "other"]);
    expect(parseLoginBatch("ada\\,ok,bo", "pw,one,two")).toEqual([
      { identifier: "ada,ok", password: "pw" },
      { identifier: "bo", password: "one" },
    ]);
  });
  it("fans a single password out to every identifier", () => {
    expect(parseLoginBatch("a, b, c", "shared-secret")).toEqual([
      { identifier: "a", password: "shared-secret" },
      { identifier: "b", password: "shared-secret" },
      { identifier: "c", password: "shared-secret" },
    ]);
  });
  it("matches passwords by position when several are given", () => {
    expect(parseLoginBatch("a,b,c", "p1,p2,p3")).toEqual([
      { identifier: "a", password: "p1" },
      { identifier: "b", password: "p2" },
      { identifier: "c", password: "p3" },
    ]);
  });
  it("caps at 10 identifiers", () => {
    const ids = Array.from({ length: 15 }, (_, i) => `u${i}`).join(",");
    expect(parseLoginBatch(ids, "pw")).toHaveLength(MAX_DEVICE_ACCOUNTS);
    expect(splitEscaped(ids)).toHaveLength(10);
  });
  it("detects a batch identifier only when an unescaped comma is present", () => {
    expect(isBatchIdentifier("ada")).toBe(false);
    expect(isBatchIdentifier("ada,bo")).toBe(true);
    expect(isBatchIdentifier("ada\\,ok")).toBe(false);
  });
});

describe("device cap and sign-out isolation", () => {
  it("refuses more than 10 live accounts", () => {
    expect(slotsLeft(10, 3)).toBe(0);
    expect(slotsLeft(8, 5)).toBe(2);
    expect(slotsLeft(0, 3)).toBe(3);
  });
  it("signing one account out leaves the others and picks a new active account", () => {
    const live = ["a", "b", "c"];
    expect(nextActiveAfterSignOut(live, "b", "b")).toBe("a");
    expect(nextActiveAfterSignOut(live, "a", "c")).toBe("c");
    expect(nextActiveAfterSignOut(["a"], "a", "a")).toBeNull();
  });
});

describe("two-step sequencing", () => {
  it("walks remaining accounts one by one", () => {
    const first = afterTwoFaSuccess({ remaining: ["u2", "u3"], signed: 1, attempted: 4 });
    expect(first).toEqual({ done: false, current: "u2", remaining: ["u3"], signed: 2, attempted: 4 });
    const last = afterTwoFaSuccess({ remaining: [], signed: 3, attempted: 4 });
    expect(last).toEqual({ done: true, signed: 4, attempted: 4 });
  });
  it("never names a failed account in the notice", () => {
    expect(signedInNotice(2, 3)).toBe("2 of 3 signed in");
    expect(signedInNotice(1, 1)).toBeNull();
  });
});

describe("rate limit is per identifier, not per request", () => {
  it("counts each account as its own attempt", () => {
    const keys = ["login-u:ada", "login-u:bo", "login-u:chi"];
    for (const k of keys) clearLimit(k);
    for (const k of keys) expect(allow(k, 8, 10 * 60_000)).toBe(true);
    // Exhaust one identifier without touching the others.
    for (let i = 0; i < 7; i++) expect(allow("login-u:ada", 8, 10 * 60_000)).toBe(true);
    expect(allow("login-u:ada", 8, 10 * 60_000)).toBe(false);
    expect(allow("login-u:bo", 8, 10 * 60_000)).toBe(true);
    for (const k of keys) clearLimit(k);
  });
  it("uses a shared rate-limit key for equivalent phone forms", () => {
    expect(identRateKey("0803 123 4567")).toBe(identRateKey("+2348031234567"));
    expect(identRateKey("Ada@Example.com")).toBe("ada@example.com");
  });
});

describe("login identifiers", () => {
  it("normalises email and Nigerian phone to E.164", () => {
    expect(normalizeEmail("  Ada@Example.COM ")).toBe("ada@example.com");
    expect(toE164Ng("0803 123 4567")).toBe("+2348031234567");
    expect(toE164Ng("2348031234567")).toBe("+2348031234567");
    expect(toE164Ng("+2348031234567")).toBe("+2348031234567");
    expect(normalizeNgPhone("08031234567")).toBe("2348031234567");
  });
  it("classifies username, email or phone", () => {
    expect(classifyLoginId("Ada.SC")).toEqual({ kind: "username", value: "ada.sc" });
    expect(classifyLoginId("Ada@Example.com")).toEqual({ kind: "email", value: "ada@example.com" });
    expect(classifyLoginId("08031234567")).toEqual({ kind: "phone", value: "+2348031234567" });
    expect(looksLikeNgPhone("08031234567")).toBe(true);
    expect(looksLikeNgPhone("ada.sc")).toBe(false);
  });
});

const SECRET_TERMS = [
  "username1, username2",
  "password1, password2",
  "comma-separated",
  "comma separated identifiers",
  "multi-login",
  "multi login",
  "dev secret",
  "parseLoginBatch",
  "splitEscaped",
];

function walk(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".git" || name === "dist" || name === ".next") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, acc);
    else if (/\.(md|json|txt)$/i.test(name) || name === "README") acc.push(p);
  }
  return acc;
}

describe("docs never mention the internal batch sign-in", () => {
  it("keeps the secret out of docs, README and help text", () => {
    const roots = [join(process.cwd(), "docs"), join(process.cwd(), "README.md")];
    const files: string[] = [];
    for (const r of roots) {
      try {
        if (statSync(r).isDirectory()) walk(r, files);
        else files.push(r);
      } catch { /* optional */ }
    }
    const hits: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, "utf8").toLowerCase();
      for (const term of SECRET_TERMS) {
        if (text.includes(term.toLowerCase())) hits.push(`${f}: ${term}`);
      }
    }
    expect(hits).toEqual([]);
  });
});
