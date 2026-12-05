import { NextResponse } from "next/server";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

/** The map attribution (already sanitised HTML). Public: every map shows it, signed in or not. */
export async function GET() {
  const { mapAttribution } = await getSettings();
  return NextResponse.json({ html: mapAttribution }, { headers: { "cache-control": "public, max-age=60" } });
}
