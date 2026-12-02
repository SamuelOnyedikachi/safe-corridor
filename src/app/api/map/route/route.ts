import { getActiveViewer } from "@/lib/guard";
import { NextResponse, type NextRequest } from "next/server";

import { isStaff } from "@/lib/permissions";
import { route } from "@/lib/map/company";

export async function GET(req: NextRequest) {
  if (!isStaff(await getActiveViewer())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const q = req.nextUrl.searchParams;
  const n = (k: string) => Number(q.get(k));
  if (![n("from_lat"), n("from_lon"), n("to_lat"), n("to_lon")].every(Number.isFinite)) return NextResponse.json({ error: "from/to required" }, { status: 400 });
  return NextResponse.json(await route([[n("from_lon"), n("from_lat")], [n("to_lon"), n("to_lat")]]));
}
