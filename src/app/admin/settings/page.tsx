import { desc } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { DRAW_ROLES, envDefaults, getSettings, getVerificationSettings, LIMITS, VERIFICATION_STEPS } from "@/lib/settings";
import { STEP_LABEL, ninProvider } from "@/lib/verification";
import { providerName, providerProblems } from "@/lib/payments";
import { redisConfigured } from "@/lib/redis";
import { hasPostgis, hasTimescale } from "@/lib/geoDb";
import { AdminPage, Panel, Field, fmtWat, ROLE_LABEL } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/ActionForm";
import { savePlatformSettings, saveCistechRead, saveVerification, setSimulation } from "../actions";
import { simulationStatus } from "@/lib/demo";
import { SimulationSwitch } from "./SimulationSwitch";

export const dynamic = "force-dynamic";
export const metadata = { title: "Platform settings" };

export default async function SettingsPage() {
  const v = await requireViewer((x) => x.isSuperAdmin, "/admin/settings");
  const [s, saved, vs, pg, ts, sim] = await Promise.all([getSettings(), db.select().from(schema.platformSettings).orderBy(desc(schema.platformSettings.updatedAt)), getVerificationSettings(), hasPostgis(), hasTimescale(), simulationStatus()]);
  const nin = ninProvider();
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
  const check = (k: "escalateToCentral" | "pageManagers" | "require2fa" | "proximityEnabled" | "agencyAutoFeed", label: string, help: string) => (
    <label className="flex items-start gap-3 rounded-lg bg-fg/5 p-3 text-sm">
      <input type="checkbox" name={k} defaultChecked={s[k]} className="mt-1 h-4 w-4 accent-[#3DDC97]" />
      <span><span className="font-medium">{label}</span><span className="block text-xs text-snow/50">{help} Default {d[k] ? "on" : "off"}.</span></span>
    </label>
  );
  return (
    <AdminPage v={v} active="/admin/settings" title="Platform settings" subtitle="Saved values override the server environment. Leave a box blank to go back to the default. Blank or invalid values never switch a safety rule off." actions={<a href="/admin/ai" className="btn btn-ghost btn-sm">AI assistance settings</a>}>
      <Panel icon="Radio" title="Simulation" hint="Super admin only. Adds or removes simulated operators, vehicles and trips so the maps have activity to show.">
        <SimulationSwitch status={sim} action={setSimulation} />
      </Panel>
      <Panel title="CisTech manifest read" hint="Who: the super admin and the central 24/7 room. Operators always see their own manifests; agencies only during a handed-off incident.">
        <div data-testid="cistech-notice" className={`mb-3 rounded-lg p-3 text-sm ring-1 ${s.cistechManifestRead === "always" ? "bg-amber/10 text-amber ring-amber/40" : "bg-mint/10 text-mint ring-mint/30"}`}>
          {s.cistechManifestRead === "always"
            ? "Now: ALWAYS. CisTech can open any passenger manifest and the full passenger directory at any time. Every view is written to the audit log."
            : "Now: DURING AN INCIDENT ONLY (default). CisTech can open a manifest, and see passengers in the directory, only while an incident on that trip is open, acknowledged or confirmed. Every view is written to the audit log."}
        </div>
        <ActionForm action={saveCistechRead} className="grid gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
          <Field label="Mode">
            <select name="cistechManifestRead" defaultValue={s.cistechManifestRead} className="dark-field">
              <option value="incident_only">During an incident only (default)</option>
              <option value="always">Always</option>
            </select>
          </Field>
          <Field label="Reason (audited)"><input name="reason" required minLength={5} placeholder="e.g. Approved by the client on 3 Dec 2026" className="dark-field" /></Field>
          <button className="btn btn-mint">Change mode</button>
        </ActionForm>
      </Panel>
      <Panel title="Passenger verification" hint="Each step can be off, optional (available to clerks) or required (blocks the passenger being added or the trip departing). Default: nothing required.">
        <ActionForm action={saveVerification} className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {VERIFICATION_STEPS.map((k) => (
              <Field key={k} label={STEP_LABEL[k]}>
                <select name={k} defaultValue={vs[k]} className="dark-field" data-testid={`verify-${k}`}>
                  <option value="off">Off</option><option value="optional">Optional</option><option value="required">Required</option>
                </select>
                {k === "nin" && <span className="mt-1 block text-[11px] text-snow/40">Provider: {nin.name}{nin.name === "none" ? " (NIN_PROVIDER=none). Checks return unavailable and never block boarding; required is refused until a provider is set." : ""}</span>}
              </Field>
            ))}
            <Field label="Platform minimum level">
              <select name="minLevel" defaultValue={String(vs.minLevel)} className="dark-field">{[0, 1, 2, 3].map((n) => <option key={n} value={n}>L{n}{n === 0 ? " (lenient default)" : ""}</option>)}</select>
              <span className="mt-1 block text-[11px] text-snow/40">Operators can set a higher minimum on their organisation page, never a lower one.</span>
            </Field>
          </div>
          <p className="text-xs text-snow/45">NIN is optional for passengers and drivers. A missing NIN never blocks boarding or departure unless you set &ldquo;NIN typed on the form&rdquo; or the NIN check to required. NINs are stored encrypted (AES-GCM) with an HMAC for lookups, shown masked, and every view is audited.</p>
          <div><button className="btn btn-mint">Save verification</button></div>
        </ActionForm>
      </Panel>
      <ActionForm action={savePlatformSettings} className="grid gap-5">
        <Panel title="Proximity alerts" hint="When a panic, duress, security, crash or staff-confirmed incident happens, drivers of other active trips nearby, or heading towards it on the same corridor, get an alert they must acknowledge (SMS after 2 minutes). Never shown on the public map.">
          <div className="grid gap-3 sm:grid-cols-2">
            {check("proximityEnabled", "Warn nearby drivers", "Rate-limited: one scan per incident per minute, at most 3 alerts per driver per 10 minutes, one per incident per trip.")}
            {num("proximityRadiusKm", "Radius", "km")}
            {num("proximityAheadKm", "Look ahead on the corridor", "km")}
            {check("agencyAutoFeed", "Automatic agency alert feed", "High-severity incidents go to matching agencies by kind and state (security → Police, NSCDC; crash → FRSC, NEMA). Incident-scoped, 48 h.")}
          </div>
          <p className="mt-2 text-xs text-snow/45">Spatial search: {pg ? "PostGIS (ST_DWithin on a GiST index)" : "built-in maths (PostGIS not installed)"} · positions: {ts ? "TimescaleDB hypertable" : "plain table"} · Redis: {redisConfigured() ? "on" : "off (in-process fallback)"}.</p>
        </Panel>
        <Panel title="Bookings and settlement" hint={`Payment provider: ${providerName()} (PAYMENT_PROVIDER)${providerProblems().length ? ` · missing ${providerProblems().join(", ")}` : ""}.`}>
          <div className="grid gap-3 sm:grid-cols-2">
            {num("feeBps", "Platform fee", "basis points, 500 = 5%")}
            {num("holdMinutes", "Seat hold", "minutes")}
            {num("missingAfterMin", "Missing passenger after arrival", "minutes")}
          </div>
        </Panel>
        <Panel title="Public map">
          <div className="grid gap-3 sm:grid-cols-2">
            {num("publicDelayMin", "Public delay", "minutes")}
            <p className="self-center text-xs text-snow/50">Now {s.publicDelayMin} min. Visitors who are not signed in see vehicles this far behind, rounded to about 2 km.</p>
          </div>
          <fieldset id="live-draw-roles" data-k="Drawing tools on the live map" className="mt-4 rounded-xl bg-fg/5 p-3 ring-1 ring-line">
            <legend className="px-1 text-xs font-semibold text-snow/80">Drawing tools on the live map</legend>
            <input type="hidden" name="liveDrawRolesShown" value="1" />
            <p className="mb-2 text-[11px] text-snow/50">Who gets the vertical drawing toolbar (select, line, circle, polygon, measure) on the live map. Off for everyone by default. You always have it; signed-out visitors never do.</p>
            <div className="grid gap-1.5 sm:grid-cols-3">
              {DRAW_ROLES.map((r) => (
                <label key={r} className="flex items-center gap-2 text-xs text-snow/75"><input type="checkbox" name="liveDrawRoles" value={r} defaultChecked={s.liveDrawRoles.includes(r)} className="accent-[var(--color-mint)]" />{ROLE_LABEL[r] ?? r}</label>
              ))}
            </div>
          </fieldset>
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
