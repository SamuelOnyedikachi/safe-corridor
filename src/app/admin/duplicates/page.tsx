import { requireViewer } from "@/lib/guard";
import { canAdminister } from "@/lib/permissions";
import { AdminPage, Panel, Badge, Empty } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/ActionForm";
import { aiOn } from "@/lib/ai/config";
import { findDuplicates, type DupPair } from "@/lib/ai/duplicates";
import { duplicateAction } from "@/app/admin/ai/actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Duplicates" };

const TITLE = { vehicle: "Vehicles", driver: "Drivers", passenger: "Passengers (last 30 days)" } as const;
const HINT = {
  vehicle: "Merging moves trips, schedules and trackers to the kept vehicle and retires the other. Same organisation only.",
  driver: "Merging moves trips and schedules to the kept driver and suspends the other account. Same organisation only.",
  passenger: "Manifests are legal records, so passengers are never merged. Link them as the same person, or mark a double entry on an open manifest as a no-show. Names shown as initials.",
} as const;

function Row({ p }: { p: DupPair }) {
  const act = duplicateAction.bind(null, p.entity, p.aId, p.bId);
  return (
    <li className="rounded-lg bg-black/20 p-3 text-sm" data-ai="dup-row">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={p.score >= 90 ? "bad" : "warn"}>{p.score}%</Badge>
        <b>{p.a}</b><span className="text-snow/40">and</span><b>{p.b}</b>
        {p.tenant && <span className="text-xs text-snow/50">{p.tenant}</span>}
      </div>
      <p className="mt-1 text-xs text-snow/60">{p.reason}{p.context ? ` · ${p.context}` : ""}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {p.canMerge && (
          <ActionForm action={act} confirm="Merge these records? This is audited and cannot be undone automatically." className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="do" value="merge" />
            <select name="keep" className="dark-field !w-auto !py-1"><option value={p.aId}>Keep {p.a}</option><option value={p.bId}>Keep {p.b}</option></select>
            <button className="btn btn-alert btn-sm">Merge</button>
          </ActionForm>
        )}
        {p.entity === "passenger" && <ActionForm action={act}><input type="hidden" name="do" value="same" /><button className="btn btn-ghost btn-sm">Same person (link)</button></ActionForm>}
        {p.canNoShow && (
          <ActionForm action={act} confirm="Mark the duplicate seat as a no-show?" className="flex items-center gap-2">
            <input type="hidden" name="do" value="noshow" />
            <select name="keep" className="dark-field !w-auto !py-1"><option value={p.aId}>Keep {p.a}</option><option value={p.bId}>Keep {p.b}</option></select>
            <button className="btn btn-ghost btn-sm">Other seat → no-show</button>
          </ActionForm>
        )}
        <ActionForm action={act}><input type="hidden" name="do" value="different" /><button className="btn btn-ghost btn-sm">Not a duplicate</button></ActionForm>
      </div>
    </li>
  );
}

/** Likely duplicates found locally (plates, hashes, character similarity). Every decision is made by an admin and audited. */
export default async function DuplicatesPage() {
  const v = await requireViewer((x) => canAdminister(x), "/admin/duplicates");
  if (!(await aiOn("duplicates"))) return <AdminPage v={v} active="/admin/duplicates" title="Duplicates"><Panel><p className="text-sm text-snow/60">Duplicate detection is switched off (or AI is off). Ask the super admin to turn it on under AI assistance.</p></Panel></AdminPage>;
  const d = await findDuplicates(v);
  return (
    <AdminPage v={v} active="/admin/duplicates" title="Possible duplicates" subtitle="Suggestions only, computed on this server (names are not sent to the AI provider). Nothing changes until you decide.">
      {(["vehicle", "driver", "passenger"] as const).map((k) => (
        <Panel key={k} title={TITLE[k]} hint={HINT[k]}>
          {d[k].length === 0 ? <Empty>No likely duplicates.</Empty> : <ul className="space-y-2">{d[k].map((p) => <Row key={`${p.aId}-${p.bId}`} p={p} />)}</ul>}
        </Panel>
      ))}
    </AdminPage>
  );
}
