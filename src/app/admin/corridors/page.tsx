import { asc, desc, eq, gt, or } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { canManageAdvisories, isCorridorAdmin } from "@/lib/permissions";
import { mapClientConfig } from "@/lib/map/config";
import { StaffHeader } from "@/components/StaffHeader";
import CorridorEditor from "./CorridorEditor";
import type { LngLat } from "@/lib/geo";

export const dynamic = "force-dynamic";
export const metadata = { title: "Risk zones & advisories" };

export default async function CorridorsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const v = await requireViewer(canManageAdvisories, "/admin/corridors");
  const { tab } = await searchParams;
  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const [rows, routes, advs] = await Promise.all([
    db.select().from(schema.riskCorridors).orderBy(asc(schema.riskCorridors.name)),
    db.select({ id: schema.routes.id, path: schema.routes.path }).from(schema.routes).where(eq(schema.routes.active, true)),
    db.select({ a: schema.advisories, by: schema.users.displayName }).from(schema.advisories).leftJoin(schema.users, eq(schema.users.id, schema.advisories.updatedBy))
      .where(or(gt(schema.advisories.updatedAt, weekAgo), eq(schema.advisories.active, true))).orderBy(desc(schema.advisories.updatedAt)).limit(200),
  ]);
  return (
    <div className="flex h-screen flex-col bg-night">
      <StaffHeader v={v} active="/admin/corridors" />
      <CorridorEditor config={mapClientConfig({ staff: true })} routes={routes as { id: string; path: LngLat[] }[]} canZones={isCorridorAdmin(v)}
        initialTab={tab === "zones" ? "zones" : "advisories"}
        advisories={advs.map(({ a, by }) => ({ id: a.id, kind: a.kind, title: a.title, details: a.details, severity: a.severity, isPublic: a.isPublic, area: a.area, expiresAt: a.expiresAt?.toISOString() ?? null,
          live: a.active && a.startsAt <= now && (!a.expiresAt || a.expiresAt > now), shapes: a.shapes, by, updatedAt: a.updatedAt.toISOString() }))}
        corridors={rows.map((c) => ({ id: c.id, name: c.name, severity: c.severity, polygon: c.polygon as LngLat[], signalLossMin: c.signalLossMin, longStopMin: c.longStopMin, activeFromHour: c.activeFromHour, activeToHour: c.activeToHour, active: c.active, version: c.version, notes: c.notes }))} />
    </div>
  );
}
