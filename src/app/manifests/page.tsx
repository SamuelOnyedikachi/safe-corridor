import { notFound } from "next/navigation";
import { requireViewer } from "@/lib/guard";
import { manifestFeed } from "@/lib/manifestAccess";
import { audit } from "@/lib/audit";
import { clientIp } from "@/lib/auth";
import { StaffHeader } from "@/components/StaffHeader";
import { NavIcon } from "@/components/nav/Icon";
import { ManifestFeed } from "@/components/manifest/ManifestFeed";

export const dynamic = "force-dynamic";
export const metadata = { title: "Manifests" };

/** Every public and private trip's manifest (super admin: convoys too; FRSC: convoys excluded), with or without an incident. */
export default async function ManifestsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const v = await requireViewer(undefined, "/manifests");
  const sp = await searchParams;
  const filters = { q: sp.q, kind: sp.kind, status: sp.status, corridor: sp.corridor };
  const feed = await manifestFeed(v, filters);
  if (!feed) notFound();
  await audit(v.user.id, "manifest_feed_view", "trip", null, `${feed.who} ${JSON.stringify(filters)}`.slice(0, 200), await clientIp());
  return (
    <div className="min-h-screen">
      <StaffHeader v={v} dark={false} />
      <main data-sc-scroll="page" className="mx-auto max-w-4xl p-5">
        <h1 className="mb-1 flex items-center gap-2.5 text-2xl font-semibold"><NavIcon name="ClipboardList" size="lg" />Manifests</h1>
        <p className="mb-4 text-sm text-snow/60">{feed.who === "super" ? "All public, private and convoy trips." : "All public and private trips. Government convoys are not included."}</p>
        <ManifestFeed rows={feed.rows} filters={filters} action="/manifests" convoys={feed.who === "super"} />
      </main>
    </div>
  );
}
