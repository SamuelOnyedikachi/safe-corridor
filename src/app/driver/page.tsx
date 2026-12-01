import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { driverContext } from "@/lib/driver";
import { mapClientConfig } from "@/lib/map/config";
import { Logo } from "@/components/Logo";
import { logout } from "@/app/login/actions";
import DriverApp from "./DriverApp";
import type { LngLat } from "@/lib/geo";

export const dynamic = "force-dynamic";
export const metadata = { title: "Driver" };

export default async function DriverPage() {
  await requireViewer((v) => v.memberships.some((m) => m.role === "driver"), "/driver");
  const ctx = await driverContext();
  let trip = null;
  if (ctx?.trip) {
    const [r] = await db.select({ r: schema.routes, plate: schema.vehicles.plate }).from(schema.routes).innerJoin(schema.vehicles, eq(schema.vehicles.id, ctx.trip.vehicleId)).where(eq(schema.routes.id, ctx.trip.routeId));
    trip = { id: ctx.trip.id, code: ctx.trip.code, status: ctx.trip.status, origin: r.r.origin, destination: r.r.destination, plate: r.plate, path: r.r.path as LngLat[] };
  }
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col bg-paper">
      <header className="flex items-center justify-between p-3"><Logo /><form action={logout}><button className="text-xs text-ink/60 underline">Sign out</button></form></header>
      <DriverApp trip={trip} config={mapClientConfig({ staff: false })} />
    </div>
  );
}
