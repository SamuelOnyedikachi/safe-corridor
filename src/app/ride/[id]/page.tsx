import { notFound, redirect } from "next/navigation";
import { getActiveViewer } from "@/lib/guard";
import { AdminPage } from "@/components/admin/ui";
import { mapClientConfig } from "@/lib/map/config";
import { riderView } from "@/lib/rides";
import { RideLive } from "./RideLive";

export const dynamic = "force-dynamic";
export const metadata = { title: "Your ride" };

export default async function RidePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = await getActiveViewer();
  if (!v) redirect(`/login?next=/ride/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const r = await riderView(v.user.id, id);
  if (!r) notFound();
  return (
    <AdminPage v={v} active="/ride" title="Your ride" icon="CarFront" back={{ fallback: "/ride" }}>
      <div className="mx-auto max-w-2xl"><RideLive initial={r} config={mapClientConfig({ staff: false })} /></div>
    </AdminPage>
  );
}
