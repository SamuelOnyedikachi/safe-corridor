import { NextResponse, type NextRequest } from "next/server";
import { findByCode } from "@/lib/liveMap";
import { allow } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

/** Trip code from a ticket → the vehicle's id on the map. Rate limited so codes cannot be guessed in bulk. */
export async function GET(req: NextRequest) {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "local";
  if (!allow(`lookup:${ip}`, 30, 60_000)) return NextResponse.json({ error: "Too many lookups, try again in a minute" }, { status: 429 });
  const code = (req.nextUrl.searchParams.get("code") ?? "").trim();
  if (!/^(SC-?)?[A-Z0-9]{5}$/i.test(code)) return NextResponse.json({ id: null });
  return NextResponse.json({ id: await findByCode(code) });
}
