import { ActionForm } from "@/components/admin/ActionForm";
import { AI_LABEL } from "@/lib/ai/shared";
import { generateBriefAction, publishBriefAction, suggestSeverityAction, applySeverityAction } from "@/app/admin/ai/actions";

type Brief = { body: string; status: string; model: string | null; generatedAt: Date; publishedAt: Date | null; editedAt: Date | null } | null;
const t = (d: Date) => new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d);

/** Staff side: draft / edit / publish the agency brief, and a severity suggestion that a person applies. */
export function AiIncidentPanel({ id, brief, briefOn, triageOn, severity, hasDescription }: { id: string; brief: Brief; briefOn: boolean; triageOn: boolean; severity: string; hasDescription: boolean }) {
  if (!briefOn && !triageOn) return null;
  return (
    <div className="space-y-3 rounded-xl bg-night p-3 ring-1 ring-amber/25" data-ai="incident-panel">
      <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-snow/60"><span className="ai-pill">AI</span>Assist</h2>
      {briefOn && (
        <div>
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold">Agency handoff brief</p>
            <ActionForm action={generateBriefAction.bind(null, id)} compact><button className="btn btn-ghost btn-sm">{brief ? "Regenerate" : "Draft brief"}</button></ActionForm>
          </div>
          <p className="mt-1 text-xs text-snow/50">Built only from what agencies may see on this incident (no names, phones or NIN). {brief ? `${brief.status === "published" ? `Published ${t(brief.publishedAt!)}` : `Draft from ${t(brief.generatedAt)}`} · ${brief.model ?? "staff"}${brief.editedAt ? " · edited by staff" : ""}` : ""}</p>
          {brief && (
            <ActionForm action={publishBriefAction.bind(null, id)} className="mt-2 grid gap-2">
              <textarea name="body" defaultValue={brief.body} rows={6} maxLength={1500} className="dark-field text-sm" />
              <p className="text-xs text-amber">{AI_LABEL}. Edit anything that is wrong before publishing.</p>
              <button className="btn btn-mint btn-sm justify-self-start">{brief.status === "published" ? "Publish update" : "Publish to agencies"}</button>
            </ActionForm>
          )}
        </div>
      )}
      {triageOn && hasDescription && (
        <div className="border-t border-line pt-3">
          <p className="text-sm font-semibold">Severity check <span className="text-xs font-normal text-snow/50">(now: {severity})</span></p>
          <ActionForm action={suggestSeverityAction.bind(null, id)} compact className="mt-1 flex flex-wrap items-center"><button className="btn btn-ghost btn-sm">Suggest from description</button></ActionForm>
          <ActionForm action={applySeverityAction.bind(null, id)} className="mt-2 flex flex-wrap items-center gap-2">
            <select name="severity" defaultValue={severity} className="dark-field !w-auto !py-1"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select>
            <input name="note" placeholder="Why (optional)" className="dark-field !w-40 !py-1" />
            <button className="btn btn-ghost btn-sm">Apply</button>
          </ActionForm>
          <p className="mt-1 text-xs text-snow/45">Severity changes only when you press Apply. It is written to the timeline and the audit log.</p>
        </div>
      )}
    </div>
  );
}

/** Agency side: the published brief only. */
export function PublishedBrief({ body, at }: { body: string; at: Date | null }) {
  return (
    <div className="rounded-xl bg-night p-3 ring-1 ring-sky/30" data-ai="published-brief">
      <h2 className="text-sm font-semibold uppercase tracking-wider text-snow/60">Brief from the control room</h2>
      <p className="mt-2 whitespace-pre-line text-sm">{body}</p>
      <p className="mt-1 text-xs text-snow/45">AI drafted, checked and published by staff{at ? ` · ${t(at)} WAT` : ""}.</p>
    </div>
  );
}
