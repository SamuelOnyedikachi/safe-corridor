import { getActiveViewer } from "@/lib/guard";
import { NextResponse } from "next/server";

import { isStaff } from "@/lib/permissions";
import { listAreas, searchAreas } from "@/lib/areas";

export const dynamic = "force-dynamic";
/** Staff only: search states, senatorial districts, LGAs and towns in the offline boundary set (?level=senatorial lists all 109). */
export async function GET(req: Request) {
  if (!isStaff(await getActiveViewer())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const level = sp.get("level");
  if (level === "senatorial" || level === "state") return NextResponse.json({ results: listAreas(level) });
  const q = sp.get("q") ?? "";
  return NextResponse.json({ results: searchAreas(q.slice(0, 60)) });
}
