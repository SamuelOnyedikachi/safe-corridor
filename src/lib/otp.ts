import { db, schema } from "@/db";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { randomInt } from "crypto";
import { hmac } from "./crypto";
import { enqueue, smsDriver } from "./sms";

export async function sendOtp(phone: string, purpose: string) {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const phoneHash = hmac(phone, "phone");
  await db.insert(schema.otpCodes).values({ phoneHash, purpose, codeHash: hmac(code, "otp:" + phoneHash), expiresAt: new Date(Date.now() + 10 * 60_000) });
  await enqueue({ to: phone, body: `Your Safe Corridor code is ${code}. It expires in 10 minutes. Do not share it.`, purpose: "otp" });
  // Only the log driver (development) shows the code on screen, so testers can complete the flow without a phone.
  return { devCode: smsDriver() === "log" && process.env.NODE_ENV !== "production" ? code : smsDriver() === "log" && process.env.SHOW_DEV_OTP === "1" ? code : null };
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
