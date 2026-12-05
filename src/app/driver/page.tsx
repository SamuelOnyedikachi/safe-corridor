import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { driverContext } from "@/lib/driver";
import { mapClientConfig } from "@/lib/map/config";
import { Logo } from "@/components/Logo";
import Link from "next/link";
import { UserRound } from "lucide-react";
import { MessagesButton } from "@/components/messages/MessagesButton";
import DriverApp from "./DriverApp";
import type { LngLat } from "@/lib/geo";

export const dynamic = "force-dynamic";
export const metadata = { title: "Driver" };

export default async function DriverPage() {
  const v = await requireViewer((v) => v.memberships.some((m) => m.role === "driver"), "/driver");
  const ctx = await driverContext();
  let trip = null;
  if (ctx?.trip) {
    const [r] = await db.select({ r: schema.routes, plate: schema.vehicles.plate }).from(schema.routes).innerJoin(schema.vehicles, eq(schema.vehicles.id, ctx.trip.vehicleId)).where(eq(schema.routes.id, ctx.trip.routeId));
    trip = { id: ctx.trip.id, code: ctx.trip.code, status: ctx.trip.status, origin: r.r.origin, destination: r.r.destination, plate: r.plate, path: r.r.path as LngLat[] };
  }
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col bg-night">
      <header className="flex items-center justify-between p-3"><Logo />
        <div className="flex items-center gap-1.5">
          <MessagesButton enabled />
          <Link href="/account" className="flex items-center gap-2 rounded-xl py-1 pl-1 pr-2 text-xs hover:bg-fg/5" data-testid="account-link" title="My account (sign out is here)">
            <span className="sc-ico !h-7 !w-7"><UserRound className="h-3.5 w-3.5" /></span><span className="max-w-[120px] truncate font-semibold">{v.user.displayName}</span>
          </Link>
        </div>
      </header>
      <div className="sc-app px-4 pb-8"><DriverApp trip={trip} config={mapClientConfig({ staff: false })} /></div>
    </div>
  );
}
