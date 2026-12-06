import { describe, it, expect } from "vitest";
import { base32Decode, base32Encode, consumeRecoveryCode, newRecoveryCodes, newTotpSecret, otpauthUrl, readPending, recoveryHash, safeNext, signPending, stepAt, totpCode, verifyTotp } from "@/lib/totp";
import { pickClientIp, sameOrigin } from "@/lib/net";
import { allow, clearLimit, sweep } from "@/lib/rateLimit";

const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890"));

describe("TOTP (RFC 6238, SHA-1, 6 digits)", () => {
  it("matches the RFC test vectors", () => {
    expect(totpCode(RFC_SECRET, stepAt(59_000))).toBe("287082");
    expect(totpCode(RFC_SECRET, stepAt(1111111109_000))).toBe("081804");
    expect(totpCode(RFC_SECRET, stepAt(1234567890_000))).toBe("005924");
    expect(totpCode(RFC_SECRET, stepAt(2000000000_000))).toBe("279037");
  });
  it("round-trips base32 and makes 160-bit secrets", () => {
    const s = newTotpSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(s).length).toBe(20);
    expect(base32Decode(s.toLowerCase().match(/.{4}/g)!.join(" ")).equals(base32Decode(s))).toBe(true);
  });
  it("accepts ±1 step for clock drift, refuses older codes and replays", () => {
    const now = 1_800_000_000_000, step = stepAt(now);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step), null, now)).toBe(step);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), null, now)).toBe(step - 1);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 1), null, now)).toBe(step + 1);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 3), null, now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step), step, now)).toBeNull(); // same code again
    expect(verifyTotp(RFC_SECRET, "12345", null, now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step).replace(/(\d{3})/, "$1 "), null, now)).toBe(step); // "123 456"
  });
  it("builds an otpauth URL for the authenticator app", () => {
    const u = new URL(otpauthUrl(RFC_SECRET, "ada"));
    expect(u.protocol).toBe("otpauth:");
    expect(u.searchParams.get("secret")).toBe(RFC_SECRET);
    expect(u.searchParams.get("issuer")).toBe("Safe Corridor");
  });
});

describe("recovery codes", () => {
  it("each code works once, in any case or spacing", () => {
    const codes = newRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    let hashes: string[] | null = codes.map(recoveryHash);
    hashes = consumeRecoveryCode(hashes, codes[3].toLowerCase().replace("-", " "));
    expect(hashes).toHaveLength(9);
    expect(consumeRecoveryCode(hashes, codes[3])).toBeNull();
    expect(consumeRecoveryCode(hashes, "nonsense")).toBeNull();
    expect(consumeRecoveryCode(null, codes[0])).toBeNull();
  });
});

describe("pending second-step token", () => {
  it("is signed, short-lived and tamper-proof", () => {
    const now = Date.now();
    const t = signPending("11111111-1111-1111-1111-111111111111", "/console", now);
    expect(readPending(t, now + 60_000)).toEqual({ userId: "11111111-1111-1111-1111-111111111111", dest: "/console", rest: [], signed: 0, attempted: 1, add: false });
    expect(readPending(t, now + 6 * 60_000)).toBeNull();
    const [body, sig] = t.split(".");
    const forged = Buffer.from(Buffer.from(body, "base64url").toString().replace("1111", "2222")).toString("base64url") + "." + sig;
    expect(readPending(forged, now)).toBeNull();
    expect(readPending("junk", now)).toBeNull();
    expect(readPending(undefined, now)).toBeNull();
  });
});

describe("safeNext (open-redirect guard)", () => {
  it("keeps local paths and rejects everything else", () => {
    expect(safeNext("/console?x=1", "/")).toBe("/console?x=1");
    for (const bad of ["//evil.example", "/\\evil.example", "https://evil.example", "/x\\y", "/a\nb", "javascript:alert(1)", "", null, 42])
      expect(safeNext(bad, "/home")).toBe("/home");
  });
});

describe("client address and origin checks", () => {
  it("trusts only the entry our proxy appended", () => {
    expect(pickClientIp("6.6.6.6, 41.58.1.2", null, 1)).toBe("41.58.1.2"); // client forged the first entry
    expect(pickClientIp("6.6.6.6, 41.58.1.2, 10.0.0.2", null, 2)).toBe("41.58.1.2");
    expect(pickClientIp("41.58.1.2", null, 3)).toBe("41.58.1.2");
    expect(pickClientIp(null, "41.58.1.9", 1)).toBe("41.58.1.9");
    expect(pickClientIp("6.6.6.6", "41.58.1.9", 0)).toBe("41.58.1.9");
  });
  it("blocks cross-site posts", () => {
    const r = (h: Record<string, string>) => new Request("http://sc.test/api/driver/panic", { method: "POST", headers: h });
    expect(sameOrigin(r({ host: "sc.test", origin: "http://sc.test" }))).toBe(true);
    expect(sameOrigin(r({ host: "sc.test", origin: "https://evil.example" }))).toBe(false);
    expect(sameOrigin(r({ host: "sc.test", origin: "null" }))).toBe(false);
    expect(sameOrigin(r({ host: "sc.test", "sec-fetch-site": "cross-site" }))).toBe(false);
    expect(sameOrigin(r({ host: "sc.test" }))).toBe(true);
  });
  it("rate limiter counts, resets and sweeps", () => {
    const k = "t4:" + Math.random();
    for (let i = 0; i < 3; i++) expect(allow(k, 3, 60_000)).toBe(true);
    expect(allow(k, 3, 60_000)).toBe(false);
    clearLimit(k);
    expect(allow(k, 3, 60_000)).toBe(true);
    allow("t4:old", 1, -1);
    const before = sweep();
    expect(before).toBeGreaterThan(0);
    expect(allow("t4:old", 1, 60_000)).toBe(true);
  });
});

describe("OTP send limit (DB)", async () => {
  const { drizzle } = await import("drizzle-orm/postgres-js");
  const { migrate } = await import("drizzle-orm/postgres-js/migrator");
  const { sql } = await import("@/db");
  const { sendOtp } = await import("@/lib/otp");
  it("sends at most 3 codes per phone per 10 minutes", async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    const phone = "+23480" + String(Math.floor(Math.random() * 1e8)).padStart(8, "0");
    for (let i = 0; i < 3; i++) expect((await sendOtp(phone, "t4")).limited).toBeFalsy();
    expect((await sendOtp(phone, "t4")).limited).toBe(true);
    const other = "+23481" + String(Math.floor(Math.random() * 1e8)).padStart(8, "0");
    expect((await sendOtp(other, "t4")).limited).toBeFalsy();
  });
});
