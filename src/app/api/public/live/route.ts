import { getActiveViewer } from "@/lib/guard";
import { NextResponse } from "next/server";

import { mapFeed } from "@/lib/liveMap";

export const dynamic = "force-dynamic";

/** Map feed for the home page. Live or delayed per vehicle is decided here from the viewer's session, never by the browser. */
export async function GET() {
  const v = await getActiveViewer();
  try {
    return NextResponse.json(await mapFeed(v), { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    console.error("[public/live]", e);
    return NextResponse.json({ error: "Feed unavailable" }, { status: 503 });
  }
}
