import { NextResponse } from "next/server";
import { allow } from "@/lib/rateLimit";
import { clientIp } from "@/lib/auth";
import { familyLiveView } from "@/lib/familyLinks";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!allow(`share-live:${await clientIp()}`, 90, 10 * 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }
  const s = await familyLiveView(token);
  if (!s) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return NextResponse.json({
    lon: "lon" in s ? s.lon : null, lat: "lat" in s ? s.lat : null,
    heading: "heading" in s ? s.heading : null, speedKph: "speedKph" in s ? s.speedKph : null,
    status: s.status, updatedAt: s.updatedAt, first: s.first,
    plate: "plate" in s ? s.plate : null, private: "private" in s ? s.private : true,
  });
}
