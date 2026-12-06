import "server-only";
import { cookies } from "next/headers";

export const NOTICE_COOKIE = "sc_notice";

export async function peekLoginNotice(): Promise<string | null> {
  return (await cookies()).get(NOTICE_COOKIE)?.value ?? null;
}

export function noticeCookieOpts() {
  return { httpOnly: true as const, sameSite: "lax" as const, path: "/", maxAge: 60, secure: (process.env.APP_URL ?? "").startsWith("https://") && process.env.NODE_ENV === "production" };
}
