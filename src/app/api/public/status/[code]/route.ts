import { NextResponse } from "next/server";
import { publicTripStatus } from "@/lib/publicStatus";

export async function GET(_req: Request, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  const s = await publicTripStatus(code);
  return s ? NextResponse.json(s) : NextResponse.json({ error: "Trip not found" }, { status: 404 });
}
