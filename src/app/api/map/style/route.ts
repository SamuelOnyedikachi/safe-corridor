import { NextResponse, type NextRequest } from "next/server";
import { fetchStyle } from "@/lib/map/company";
import { toDark } from "@/lib/map/darkStyle";

export const dynamic = "force-dynamic";
let cache: { at: number; style: Record<string, unknown>; provider: string } | null = null;

/** Proxies the company map style so MAP_API_KEY stays on the server. Falls back to the public OSM style. */
export async function GET(req: NextRequest) {
  const variant = req.nextUrl.searchParams.get("variant") === "light" ? "light" : "dark";
  try {
    if (!cache || Date.now() - cache.at > (cache.provider === "company" ? 10 * 60_000 : 60_000)) {
      const r = await fetchStyle();
      cache = { at: Date.now(), ...r };
    }
    const base = { ...cache.style, metadata: { ...((cache.style.metadata as object) ?? {}), "sc:provider": cache.provider } };
    const style = variant === "dark" ? toDark(base) : base;
    return NextResponse.json(style, { headers: { "Cache-Control": "private, max-age=300" } });
  } catch {
    return NextResponse.json({ error: "No map style reachable" }, { status: 502 });
  }
}
