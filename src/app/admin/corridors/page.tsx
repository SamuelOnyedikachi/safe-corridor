import { asc } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { isCorridorAdmin } from "@/lib/permissions";
import { mapClientConfig } from "@/lib/map/config";
import { StaffHeader } from "@/components/StaffHeader";
import CorridorEditor from "./CorridorEditor";
import type { LngLat } from "@/lib/geo";

export const dynamic = "force-dynamic";
export const metadata = { title: "Risk corridors" };

export default async function CorridorsPage() {
  const v = await requireViewer(isCorridorAdmin, "/admin/corridors");
  const [rows, routes] = await Promise.all([db.select().from(schema.riskCorridors).orderBy(asc(schema.riskCorridors.name)), db.select({ id: schema.routes.id, path: schema.routes.path }).from(schema.routes)]);
  return (
    <div className="flex h-screen flex-col bg-night">
      <StaffHeader v={v} active="/admin/corridors" />
      <CorridorEditor config={mapClientConfig({ staff: true })} routes={routes as { id: string; path: LngLat[] }[]}
        corridors={rows.map((c) => ({ id: c.id, name: c.name, severity: c.severity, polygon: c.polygon as LngLat[], signalLossMin: c.signalLossMin, longStopMin: c.longStopMin, activeFromHour: c.activeFromHour, activeToHour: c.activeToHour, active: c.active, version: c.version, notes: c.notes }))} />
    </div>
  );
}
