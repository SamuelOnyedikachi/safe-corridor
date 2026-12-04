import { NextResponse } from "next/server";
import { bearerFrom, revokeToken } from "@/lib/auth";

export async function POST(req: Request) {
  const t = bearerFrom(req.headers.get("authorization"));
  if (t) await revokeToken(t);
  return NextResponse.json({ ok: true });
}
