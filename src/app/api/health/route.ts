import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { mapHealth } from "@/lib/map/company";

export const dynamic = "force-dynamic";
export async function GET() {
  let dbOk = false;
  try { await db.execute(sql`select 1`); dbOk = true; } catch { /* reported below */ }
  const map = mapHealth();
  return NextResponse.json({ ok: dbOk, db: dbOk, companyMap: map.ok ? "ok" : "degraded", time: new Date().toISOString() }, { status: dbOk ? 200 : 503 });
}
