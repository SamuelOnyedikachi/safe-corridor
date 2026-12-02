import { getActiveViewer } from "@/lib/guard";
import { NextResponse, type NextRequest } from "next/server";

import { isStaff } from "@/lib/permissions";
import { search } from "@/lib/map/company";
import { TOWNS } from "@/lib/towns";

export async function GET(req: NextRequest) {
  if (!isStaff(await getActiveViewer())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (q.length < 2) return NextResponse.json({ results: [] });
  try { return NextResponse.json({ results: (await search(q)).slice(0, 10), source: "company" }); }
  catch {
    const local = TOWNS.filter((t) => t.name.toLowerCase().includes(q.toLowerCase())).slice(0, 10).map((t) => ({ name: t.name, type: "town", lat: t.at[1], lon: t.at[0] }));
    return NextResponse.json({ results: local, source: "local" });
  }
}
