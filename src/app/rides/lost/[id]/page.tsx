import { notFound, redirect } from "next/navigation";
import { getActiveViewer } from "@/lib/guard";
import { AdminPage } from "@/components/admin/ui";
import { lostThread } from "@/lib/lostItems";
import { LostThreadView } from "./LostThreadView";

export const dynamic = "force-dynamic";
export const metadata = { title: "Left item" };

export default async function LostItemPage({ params }: { params: Promise<{ id: string }> }) {
  const v = await getActiveViewer();
  const { id } = await params;
  if (!v) redirect(`/login?next=/rides/lost/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const t = await lostThread(v, id);
  if (!t) notFound();
  const fallback = t.role === "operator" ? "/lost-items" : "/rides";
  return (
    <AdminPage v={v} active={t.role === "operator" ? "/lost-items" : "/rides"} title="Left item" icon="Package" back={{ fallback }}>
      <div className="mx-auto max-w-2xl"><LostThreadView t={t} /></div>
    </AdminPage>
  );
}
