import { desc } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { envDefaults, getSettings, LIMITS } from "@/lib/settings";
import { AdminPage, Panel, Field, fmtWat } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/ActionForm";
import { savePlatformSettings } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Platform settings" };

export default async function SettingsPage() {
  const v = await requireViewer((x) => x.isSuperAdmin, "/admin/settings");
  const [s, saved] = await Promise.all([getSettings(), db.select().from(schema.platformSettings).orderBy(desc(schema.platformSettings.updatedAt))]);
  const d = envDefaults();
  const over = new Map(saved.map((r) => [r.key, r]));
  const val = (k: string) => (over.has(k) ? String(over.get(k)!.value) : "");
  const hint = (k: keyof typeof d) => `Default ${String(d[k])}${over.has(k) ? ` · changed ${fmtWat(over.get(k)!.updatedAt)} WAT` : " (from the server environment)"}`;
  const num = (k: keyof typeof LIMITS, label: string, unit: string) => (
    <Field label={`${label} (${unit})`}>
      <input name={k} type="number" min={LIMITS[k][0]} max={LIMITS[k][1]} defaultValue={val(k)} placeholder={String(d[k])} className="dark-field" />
      <span className="mt-1 block text-[11px] text-snow/40">{hint(k)} · allowed {LIMITS[k][0]}–{LIMITS[k][1]}</span>
    </Field>
  );
  const check = (k: "escalateToCentral" | "pageManagers" | "require2fa", label: string, help: string) => (
    <label className="flex items-start gap-3 rounded-lg bg-black/20 p-3 text-sm">
      <input type="checkbox" name={k} defaultChecked={s[k]} className="mt-1 h-4 w-4 accent-[#3DDC97]" />
      <span><span className="font-medium">{label}</span><span className="block text-xs text-snow/50">{help} Default {d[k] ? "on" : "off"}.</span></span>
    </label>
  );
  return (
    <AdminPage v={v} active="/admin/settings" title="Platform settings" subtitle="Saved values override the server environment. Leave a box blank to go back to the default. Blank or invalid values never switch a safety rule off.">
      <ActionForm action={savePlatformSettings} className="grid gap-5">
        <Panel title="Public map">
          <div className="grid gap-3 sm:grid-cols-2">
            {num("publicDelayMin", "Public delay", "minutes")}
            <p className="self-center text-xs text-snow/50">Now {s.publicDelayMin} min. Visitors who are not signed in see vehicles this far behind, rounded to about 2 km.</p>
          </div>
        </Panel>
        <Panel title="Alarm escalation ladder" hint="Applies to alarms nobody has acknowledged.">
          <div className="grid gap-3 sm:grid-cols-2">
            {num("defaultAckSeconds", "Default acknowledge timer", "seconds")}
            {num("reminderMinutes", "Reminder interval after paging", "minutes")}
            {check("escalateToCentral", "Step 1: move to the central 24/7 room", "When the operator's room misses the timer.")}
            {check("pageManagers", "Step 2: SMS the operator's duty line", "When the alarm is still not acknowledged.")}
          </div>
          <p className="mt-3 text-xs text-snow/45">Each operator can set its own timer on its organisation page. After step 2, reminders repeat until someone acknowledges.</p>
        </Panel>
        <Panel title="SMS">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Provider">
              <select name="smsDriver" defaultValue={val("smsDriver")} className="dark-field">
                <option value="">Default ({d.smsDriver})</option><option value="log">Log only (no real SMS)</option><option value="termii">Termii</option>
              </select>
              <span className="mt-1 block text-[11px] text-snow/40">Now {s.smsDriver}. The Termii API key stays in the server environment (TERMII_API_KEY).</span>
            </Field>
            <Field label="Sender ID">
              <input name="smsSenderId" defaultValue={val("smsSenderId")} placeholder={d.smsSenderId} maxLength={11} className="dark-field" />
              <span className="mt-1 block text-[11px] text-snow/40">Must be registered with the NCC through your SMS provider. {hint("smsSenderId")}</span>
            </Field>
          </div>
        </Panel>
        <Panel title="Data retention and security">
          <div className="grid gap-3 sm:grid-cols-2">
            {num("retentionDays", "Delete passenger data and positions after", "days")}
            {check("require2fa", "Require two-step sign-in for admins and control rooms", "They are asked to set it up on their next page load.")}
            {num("overduePercent", "Overdue alarm after", "% of expected time")}
          </div>
          <p className="mt-3 text-xs text-snow/45">Records tied to an incident under legal hold are kept regardless. A departed trip that has not arrived raises an overdue alarm once it has gone past this percentage of the route's expected time (default 150%).</p>
        </Panel>
        <div><button className="btn btn-mint">Save settings</button></div>
      </ActionForm>
    </AdminPage>
  );
}
