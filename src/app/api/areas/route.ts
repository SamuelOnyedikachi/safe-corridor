import { getActiveViewer } from "@/lib/guard";
import { NextResponse } from "next/server";

import { isStaff } from "@/lib/permissions";
import { searchAreas } from "@/lib/areas";

export const dynamic = "force-dynamic";
/** Staff only: search states, LGAs and towns in the offline boundary set. */
export async function GET(req: Request) {
  if (!isStaff(await getActiveViewer())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const q = new URL(req.url).searchParams.get("q") ?? "";
  return NextResponse.json({ results: searchAreas(q.slice(0, 60)) });
}
