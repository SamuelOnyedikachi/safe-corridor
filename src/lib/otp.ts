import { db, schema } from "@/db";
import { and, count, desc, eq, gt, isNull } from "drizzle-orm";
import { randomInt } from "crypto";
import { hmac } from "./crypto";
import { enqueue } from "./sms";
import { getSettings } from "./settings";

export const OTP_SENDS_PER_10_MIN = 3;

export async function sendOtp(phone: string, purpose: string): Promise<{ devCode: string | null; limited?: boolean }> {
  const recentHash = hmac(phone, "phone");
  const [{ n }] = await db.select({ n: count() }).from(schema.otpCodes).where(and(eq(schema.otpCodes.phoneHash, recentHash), gt(schema.otpCodes.createdAt, new Date(Date.now() - 10 * 60_000))));
  // Each SMS costs money and can be used to harass a number, so a phone gets at most 3 codes per 10 minutes.
  if (n >= OTP_SENDS_PER_10_MIN) return { devCode: null, limited: true };
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const phoneHash = hmac(phone, "phone");
  await db.insert(schema.otpCodes).values({ phoneHash, purpose, codeHash: hmac(code, "otp:" + phoneHash), expiresAt: new Date(Date.now() + 10 * 60_000) });
  await enqueue({ to: phone, body: `Your Safe Corridor code is ${code}. It expires in 10 minutes. Do not share it.`, purpose: "otp" });
  // Only the log driver (development) shows the code on screen, so testers can complete the flow without a phone.
  const logOnly = (await getSettings()).smsDriver === "log";
  return { devCode: logOnly && (process.env.NODE_ENV !== "production" || process.env.SHOW_DEV_OTP === "1") ? code : null };
}

export async function checkOtp(phone: string, purpose: string, code: string) {
  const phoneHash = hmac(phone, "phone");
  const [row] = await db.select().from(schema.otpCodes)
    .where(and(eq(schema.otpCodes.phoneHash, phoneHash), eq(schema.otpCodes.purpose, purpose), isNull(schema.otpCodes.usedAt), gt(schema.otpCodes.expiresAt, new Date())))
    .orderBy(desc(schema.otpCodes.createdAt)).limit(1);
  if (!row || row.attempts >= 5) return false;
  const ok = row.codeHash === hmac(code.trim(), "otp:" + phoneHash);
  await db.update(schema.otpCodes).set(ok ? { usedAt: new Date() } : { attempts: row.attempts + 1 }).where(eq(schema.otpCodes.id, row.id));
  return ok;
}
