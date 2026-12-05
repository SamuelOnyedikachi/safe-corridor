import { publicTripStatus } from "@/lib/publicStatus";
import { allowShared } from "@/lib/rateLimit";
import { formatUssdStatus, ussdAuthorized } from "@/lib/ussd";

export const dynamic = "force-dynamic";
export { formatUssdStatus, ussdAuthorized } from "@/lib/ussd";

/**
 * USSD callback (Africa's Talking-style form POST: sessionId, phoneNumber, text).
 * Enable with USSD_ENABLED=true. Optional USSD_CALLBACK_SECRET: set the same value as `?token=` on the
 * callback URL (or send it as X-USSD-Token). Menu: 1 = delayed public trip status, 2 = emergency numbers.
 * Booking over USSD is not built; replies start with CON (continue) or END (finish).
 */
export async function POST(req: Request) {
  if (process.env.USSD_ENABLED !== "true") return new Response("END USSD is not enabled.", { status: 404, headers: { "content-type": "text/plain" } });
  if (!ussdAuthorized(req)) return new Response("END Unauthorised.", { status: 401, headers: { "content-type": "text/plain" } });
  const f = await req.formData().catch(() => null);
  const phone = String(f?.get("phoneNumber") ?? "");
  const text = String(f?.get("text") ?? "").trim();
  const reply = (s: string) => new Response(s, { headers: { "content-type": "text/plain" } });
  if (!(await allowShared(`ussd:${phone || "unknown"}`, 20, 10 * 60_000))) return reply("END Too many requests. Try later.");
  const parts = text ? text.split("*") : [];
  if (!parts.length) return reply("CON Safe Corridor\n1. Trip status\n2. Emergency numbers");
  if (parts[0] === "2") return reply("END Emergency 112\nFRSC 122\nPolice 112");
  if (parts[0] === "1" && parts.length === 1) return reply("CON Enter trip code (e.g. SC-1234):");
  if (parts[0] === "1") {
    const code = parts[1].toUpperCase().replace(/\s+/g, "").slice(0, 20);
    const s = await publicTripStatus(code);
    return reply(formatUssdStatus(s, code));
  }
  return reply("END Invalid choice.");
}
