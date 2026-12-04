import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { allowShared } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

/**
 * USSD: STUB (Africa's Talking-style form callback: sessionId, phoneNumber, text). Enabled only with USSD_ENABLED=true.
 * Menu: 1 = trip status by code (same coarse, delayed public view as /status), 2 = emergency numbers.
 * Booking over USSD and an aggregator contract are not built; replies start with CON (continue) or END (finish).
 */
export async function POST(req: Request) {
  if (process.env.USSD_ENABLED !== "true") return new Response("END USSD is not enabled.", { status: 404, headers: { "content-type": "text/plain" } });
  const f = await req.formData().catch(() => null);
  const phone = String(f?.get("phoneNumber") ?? "");
  const text = String(f?.get("text") ?? "").trim();
  const reply = (s: string) => new Response(s, { headers: { "content-type": "text/plain" } });
  if (!(await allowShared(`ussd:${phone}`, 20, 10 * 60_000))) return reply("END Too many requests. Try later.");
  const parts = text ? text.split("*") : [];
  if (!parts.length) return reply("CON Safe Corridor\n1. Trip status\n2. Emergency numbers");
  if (parts[0] === "2") return reply("END Emergency 112\nFRSC 122\nPolice 112");
  if (parts[0] === "1" && parts.length === 1) return reply("CON Enter trip code (e.g. SC-1234):");
  if (parts[0] === "1") {
    const code = parts[1].toUpperCase().replace(/\s+/g, "").slice(0, 20);
    const [t] = await db.select({ status: schema.trips.status }).from(schema.trips).where(eq(schema.trips.code, code));
    if (!t) return reply("END Trip not found.");
    return reply(`END Trip ${code}: ${t.status}. Details: ${process.env.APP_URL ?? ""}/status/${code}`);
  }
  return reply("END Invalid choice.");
}
