import { getActiveViewer } from "@/lib/guard";
import { NextResponse } from "next/server";

import { isStaff } from "@/lib/permissions";
import { getArea } from "@/lib/areas";

export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isStaff(await getActiveViewer())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const km = Math.min(50, Math.max(1, Number(new URL(req.url).searchParams.get("km")) || 5));
  const a = getArea(decodeURIComponent(id), km);
  return a ? NextResponse.json(a) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
