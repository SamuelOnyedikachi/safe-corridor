import { InfoTip } from "@/components/ui/Tooltip";
import { desc } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { DRAW_ROLES, envDefaults, getSettings, getVerificationSettings, LIMITS, SETTING_SWITCHES, VERIFICATION_STEPS } from "@/lib/settings";
import { STEP_LABEL, ninProvider } from "@/lib/verification";
import { providerName, providerProblems } from "@/lib/payments";
import { redisConfigured } from "@/lib/redis";
import { hasPostgis, hasTimescale } from "@/lib/geoDb";
import { AdminPage, Panel, Field, fmtWat, ROLE_LABEL } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/ActionForm";
import { savePlatformSettings, saveMapAttribution, saveCistechRead, saveVerification, setSimulation } from "../actions";
import { simulationStatus } from "@/lib/demo";
import { SimulationSwitch } from "./SimulationSwitch";
import { AttributionEditor } from "./AttributionEditor";
import { DEFAULT_ATTRIBUTION } from "@/lib/map/attribution";

export const dynamic = "force-dynamic";
export const metadata = { title: "Platform settings" };

export default async function SettingsPage() {
  const v = await requireViewer((x) => x.isSuperAdmin, "/admin/settings");
  const [s, saved, vs, pg, ts, sim] = await Promise.all([getSettings(), db.select().from(schema.platformSettings).orderBy(desc(schema.platformSettings.updatedAt)), getVerificationSettings(), hasPostgis(), hasTimescale(), simulationStatus()]);
  const nin = ninProvider();
  const d = envDefaults();
  const over = new Map(saved.map((r) => [r.key, r]));
  const val = (k: string) => (over.has(k) ? String(over.get(k)!.value) : "");
  const hint = (k: keyof typeof d) => `Default ${String(d[k])}${over.has(k) ? ` · changed ${fmtWat(over.get(k)!.updatedAt)}` : ""}`;
  const num = (k: keyof typeof LIMITS, label: string, unit: string) => (
    <Field label={`${label} (${unit})`}>
      <input name={k} type="number" min={LIMITS[k][0]} max={LIMITS[k][1]} defaultValue={val(k)} placeholder={String(d[k])} className="dark-field" />
      <span className="mt-1 block text-[11px] text-snow/40">{hint(k)} · {LIMITS[k][0]}–{LIMITS[k][1]}</span>
    </Field>
  );
  const check = (k: (typeof SETTING_SWITCHES)[number], label: string) => (
    <label className="flex items-start gap-3 rounded-lg bg-fg/5 p-3 text-sm">
      <input type="checkbox" name={k} defaultChecked={s[k]} className="mt-1 h-4 w-4 accent-[#3DDC97]" />
      <span className="font-medium">{label}</span>
    </label>
  );
  return (
    <AdminPage v={v} active="/admin/settings" title="Platform settings" actions={<a href="/admin/ai" className="btn btn-ghost btn-sm">AI assistance settings</a>}>
      <Panel icon="Radio" title="Simulation" info={{ text: "Adds or removes simulated operators, vehicles and trips on the live map and control room. Real data is never touched.", doc: "admin-settings#simulation" }}>
        <SimulationSwitch status={sim} action={setSimulation} />
      </Panel>
      <Panel title="CisTech manifest read" info={{ text: "Controls when platform support can open passenger manifests. Every view is audited. Choose Always only with a reason.", doc: "manifests-privacy#cistech-read" }}>
        <div data-testid="cistech-notice" className={`mb-3 rounded-lg p-3 text-sm ring-1 ${s.cistechManifestRead === "always" ? "bg-amber/10 text-amber ring-amber/40" : "bg-mint/10 text-mint ring-mint/30"}`}>
          {s.cistechManifestRead === "always"
            ? "Now: always. Every view is audited."
            : "Now: during an incident only (default). Every view is audited."}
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
      <Panel title="Map attribution" info={{ text: "Shown bottom-right on every map. Links and simple formatting only; anything else is removed.", doc: "admin-settings#map-attribution" }}>
        <AttributionEditor action={saveMapAttribution} current={over.has("mapAttribution") ? s.mapAttribution : ""} fallback={DEFAULT_ATTRIBUTION} />
      </Panel>
      <Panel title="Passenger verification" info={{ text: "Off, optional or required per step. Required blocks adding the passenger or departing. A missing NIN never blocks unless you require it.", doc: "verification#steps" }}>
        <ActionForm action={saveVerification} className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {VERIFICATION_STEPS.map((k) => (
              <Field key={k} label={STEP_LABEL[k]}>
                <select name={k} defaultValue={vs[k]} className="dark-field" data-testid={`verify-${k}`}>
                  <option value="off">Off</option><option value="optional">Optional</option><option value="required">Required</option>
                </select>
                {k === "nin" && <span className="mt-1 block text-[11px] text-snow/40">Provider: {nin.name}</span>}
              </Field>
            ))}
            <Field label="Platform minimum level">
              <select name="minLevel" defaultValue={String(vs.minLevel)} className="dark-field">{[0, 1, 2, 3].map((n) => <option key={n} value={n}>L{n}{n === 0 ? " (lenient default)" : ""}</option>)}</select>
            </Field>
          </div>
          <div><button className="btn btn-mint">Save verification</button></div>
        </ActionForm>
      </Panel>
      <ActionForm action={savePlatformSettings} className="grid gap-5">
        <Panel title="Proximity alerts" info={{ text: "Warns drivers near or heading towards a serious incident. Rate-limited; never shown on the public map.", doc: "incidents#proximity-alerts" }}>
          <div className="grid gap-3 sm:grid-cols-2">
            {check("proximityEnabled", "Warn nearby drivers")}
            {num("proximityRadiusKm", "Radius", "km")}
            {num("proximityAheadKm", "Look ahead on the corridor", "km")}
            {check("agencyAutoFeed", "Automatic agency alert feed")}
          </div>
          <div className="mt-3 grid gap-3 border-t border-line pt-3 sm:grid-cols-2" data-testid="geofence-settings">
            {check("geofencesEnabled", "Geofence zones (alarms and notices)")}
            {check("zoneWarnings", "Warn drivers entering advisory and risk zones")}
            {check("autoDepart", "Auto-depart when a boarding vehicle leaves its park")}
            {check("privateGeofences", "Warn private travellers in no-go, restricted, advisory and risk zones")}
          </div>
          <p className="mt-2 text-xs text-snow/45">PostGIS {pg ? "on" : "off"} · TimescaleDB {ts ? "on" : "off"} · Redis {redisConfigured() ? "on" : "off"}</p>
        </Panel>
        <Panel title="Private trips and ambulances" info={{ text: "Private trips: travellers register their own car in the Passenger app. Ambulance services apply at /ambulance/join.", doc: "admin-settings#private-ambulance" }}>
          <div className="grid gap-3 sm:grid-cols-2">
            {check("privateTripsEnabled", "Private interstate trips")}
            {check("ambulanceOnboarding", "Ambulance self-onboarding")}
            {num("privateGraceMin", "Private trip overdue after ETA", "minutes")}
            {num("privateSignalMin", "…and no signal for", "minutes")}
            {num("ambulanceRadiusKm", "Ambulance search radius", "km")}
            {num("hospitalBufferKm", "Hospital import: distance from highway", "km")}
            {num("hospitalNearKm", "Nearest hospitals on an incident within", "km")}
          </div>
        </Panel>
        <Panel title="Bookings and settlement" hint={`${providerName()}${providerProblems().length ? ` · missing ${providerProblems().join(", ")}` : ""}`}>
          <div className="grid gap-3 sm:grid-cols-2">
            {num("feeBps", "Platform fee", "basis points, 500 = 5%")}
            {num("holdMinutes", "Seat hold", "minutes")}
            {num("missingAfterMin", "Missing passenger after arrival", "minutes")}
          </div>
        </Panel>
        <Panel title="Public map">
          <div className="grid gap-3 sm:grid-cols-2">
            {num("publicDelayMin", "Public delay", "minutes")}
            <p className="self-center text-xs text-snow/50">Now {s.publicDelayMin} min</p>
          </div>
          <fieldset id="live-draw-roles" data-k="Drawing tools on the live map" className="mt-4 rounded-xl bg-fg/5 p-3 ring-1 ring-line">
            <legend className="flex items-center gap-1 px-1 text-xs font-semibold text-snow/80">Drawing tools on the live map<InfoTip text="Roles that get the drawing toolbar on the live map. Off for everyone by default; signed-out visitors never get it." doc="admin-settings#live-draw-roles" /></legend>
            <input type="hidden" name="liveDrawRolesShown" value="1" />
            <div className="grid gap-1.5 sm:grid-cols-3">
              {DRAW_ROLES.map((r) => (
                <label key={r} className="flex items-center gap-2 text-xs text-snow/75"><input type="checkbox" name="liveDrawRoles" value={r} defaultChecked={s.liveDrawRoles.includes(r)} className="accent-[var(--color-mint)]" />{ROLE_LABEL[r] ?? r}</label>
              ))}
            </div>
          </fieldset>
        </Panel>
        <Panel title="Alarm escalation ladder" info={{ text: "How unacknowledged alarms escalate. Operators can set a longer timer on their organisation page.", doc: "incidents#ack-timers" }}>
          <div className="grid gap-3 sm:grid-cols-2">
            {num("defaultAckSeconds", "Default acknowledge timer", "seconds")}
            {num("reminderMinutes", "Reminder interval after paging", "minutes")}
            {check("escalateToCentral", "Step 1: move to the central 24/7 room")}
            {check("pageManagers", "Step 2: SMS the operator's duty line")}
          </div>
        </Panel>
        <Panel title="SMS">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Provider">
              <select name="smsDriver" defaultValue={val("smsDriver")} className="dark-field">
                <option value="">Default ({d.smsDriver})</option><option value="log">Log only (no real SMS)</option><option value="termii">Termii</option>
              </select>
              <span className="mt-1 block text-[11px] text-snow/40">Now {s.smsDriver}</span>
            </Field>
            <Field label="Sender ID">
              <input name="smsSenderId" defaultValue={val("smsSenderId")} placeholder={d.smsSenderId} maxLength={11} className="dark-field" />
              <span className="mt-1 block text-[11px] text-snow/40">{hint("smsSenderId")}</span>
            </Field>
          </div>
        </Panel>
        <Panel title="Data retention and security" info={{ text: "How long passenger data and positions are kept. Records on legal hold are kept regardless.", doc: "admin-settings#retention" }}>
          <div className="grid gap-3 sm:grid-cols-2">
            {num("retentionDays", "Delete passenger data and positions after", "days")}
            {num("movementRetentionDays", "Delete everyday rides after", "days")}
            {check("require2fa", "Require two-step sign-in for admins and control rooms")}
            {num("overduePercent", "Overdue alarm after", "% of expected time")}
          </div>
        </Panel>
        <div><button className="btn btn-mint">Save settings</button></div>
      </ActionForm>
    </AdminPage>
  );
}
