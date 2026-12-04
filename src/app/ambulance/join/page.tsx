import Link from "next/link";
import { Logo } from "@/components/Logo";
import { ActionForm } from "@/components/admin/ActionForm";
import { StateLgaPicker } from "@/components/geo/StatePicker";
import { PinPicker } from "@/components/geo/PinPicker";
import { mapClientConfig } from "@/lib/map/config";
import { getSettings } from "@/lib/settings";
import ROUTES from "@/lib/demo/routes.json";
import { applyAmbulance } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Ambulance services: join Safe Corridor" };
const HIGHWAYS = [...new Set((ROUTES as { stops: string[] }[]).map((r) => `${r.stops[0]} – ${r.stops[r.stops.length - 1]}`))];
const inp = "w-full rounded-lg bg-fg/5 px-3 py-2 text-sm ring-1 ring-fg/10";
const lbl = "block text-xs text-snow/60";

/** Public self-onboarding for private and government ambulance services. Applications wait for super admin verification. */
export default async function JoinAmbulance() {
  const open = (await getSettings()).ambulanceOnboarding;
  return (
    <main className="min-h-screen px-5 py-6">
      <div className="mx-auto max-w-2xl">
        <Link href="/"><Logo /></Link>
        <div className="card mt-6 p-6">
          <h1 className="text-2xl font-semibold">Ambulance services on the highways</h1>
          <p className="mt-2 text-sm text-snow/70">Free for private and government services. <a href="/docs/ambulances" className="text-mint underline">How it works</a></p>
          {!open ? <p className="mt-5 rounded-lg bg-amber/10 p-3 text-sm text-amber ring-1 ring-amber/30">Applications are closed right now. Please check back soon.</p> : (
            <ActionForm action={applyAmbulance} resetOnOk className="mt-6 grid gap-4">
              <input name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden />
              <div className="grid gap-3 sm:grid-cols-2">
                <label className={`${lbl} sm:col-span-2`}>Organisation name<input name="orgName" required minLength={3} className={inp} placeholder="e.g. Lokoja Rapid Response Ambulance" /></label>
                <label className={lbl}>Type<select name="providerType" required className={inp} defaultValue=""><option value="" disabled>Choose</option><option value="government">Government (federal, state or LGA)</option><option value="private">Private</option></select></label>
                <label className={lbl}>Licence or registration number<input name="licenceNo" className={inp} placeholder="Ministry licence, CAC RC number…" /></label>
                <label className={lbl}>Contact person<input name="contactName" required className={inp} /></label>
                <label className={lbl}>Email<input name="contactEmail" type="email" required className={inp} /></label>
                <label className={lbl}>24/7 phone<input name="phone1" type="tel" required className={inp} placeholder="0803 000 0000" /></label>
                <label className={lbl}>Second phone (optional)<input name="phone2" type="tel" className={inp} /></label>
              </div>
              <fieldset className="grid gap-3"><legend className="mb-1 text-sm font-semibold">Your base</legend>
                <StateLgaPicker stateName="baseState" lgaName="baseLga" />
                <label className={lbl}>Address<input name="baseAddress" className={inp} placeholder="Street, landmark" /></label>
                <PinPicker config={mapClientConfig({ staff: false })} />
              </fieldset>
              <fieldset><legend className="mb-1 text-sm font-semibold">Highways you cover</legend>
                <div className="grid gap-1 sm:grid-cols-2">{HIGHWAYS.map((h) => <label key={h} className="flex items-center gap-2 text-sm"><input type="checkbox" name="highway" value={h} /> {h}</label>)}</div>
              </fieldset>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className={lbl}>Coverage radius (km)<input name="coverageKm" type="number" min={5} max={300} defaultValue={50} className={inp} /></label>
                <label className={lbl}>Ambulances (units)<input name="units" type="number" min={1} max={200} defaultValue={1} className={inp} /></label>
                <label className={lbl}>Hours<select name="is24h" className={inp}><option value="yes">24 hours, every day</option><option value="no">Set hours</option></select></label>
                <label className={`${lbl} sm:col-span-3`}>If not 24 hours, when?<input name="hours" className={inp} placeholder="e.g. 06:00–22:00 daily" /></label>
              </div>
              <label className={lbl}>Licence documents (PDF or image, up to 3 files, 7.5 MB)<input name="docs" type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/*" className={inp} /></label>
              <p className="text-xs text-snow/50">Used only for verification and emergency requests. Documents are encrypted.</p>
              <button className="btn btn-primary" data-testid="ambulance-apply">Send application</button>
            </ActionForm>
          )}
        </div>
      </div>
    </main>
  );
}
