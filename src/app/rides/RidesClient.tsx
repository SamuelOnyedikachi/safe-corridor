"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Activity, BadgeCheck, Bluetooth, Camera, Car, Check, ChevronRight, MapPin, MoreHorizontal, Package, Route, ShieldCheck, Trash2, Wifi, X } from "lucide-react";
import { nativePlatform, nativeSync } from "@/components/global/native";
import { MOVEMENT_EVENT, type MovementPrefs } from "@/components/global/MovementTracker";
import type { RideView } from "@/lib/movement/server";
import { changeRideMode, confirmRide, deleteMyRides, hideMyRide, reportLostItem } from "./actions";

const TZ = "Africa/Lagos";
const hm = (iso: string) => new Intl.DateTimeFormat("en-NG", { hour: "2-digit", minute: "2-digit", timeZone: TZ }).format(new Date(iso));
const dayKey = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(iso));
const km = (m: number) => (m < 1000 ? `${m} m` : `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`);
function dayLabel(key: string) {
  const today = dayKey(new Date().toISOString()), yest = dayKey(new Date(Date.now() - 86_400_000).toISOString());
  if (key === today) return "Today";
  if (key === yest) return "Yesterday";
  return new Intl.DateTimeFormat("en-NG", { weekday: "long", day: "numeric", month: "short", timeZone: TZ }).format(new Date(`${key}T12:00:00+01:00`));
}

/* ---------------- Consent ---------------- */

function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200 motion-reduce:transition-none disabled:opacity-40 ${on ? "bg-mint" : "bg-fg/15"}`}>
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,.3)] transition-transform duration-200 motion-reduce:transition-none ${on ? "translate-x-[22px]" : "translate-x-0.5"}`} />
    </button>
  );
}

async function askMotion(): Promise<boolean> {
  const D = (typeof window !== "undefined" ? window.DeviceMotionEvent : undefined) as unknown as { requestPermission?: () => Promise<string> } | undefined;
  if (!D) return false;
  if (typeof D.requestPermission === "function") { try { return (await D.requestPermission()) === "granted"; } catch { return false; } }
  return true;
}
const askLocation = () => new Promise<boolean>((res) => {
  if (!("geolocation" in navigator)) return res(false);
  navigator.geolocation.getCurrentPosition(() => res(true), (e) => res(e.code !== 1), { timeout: 15_000, maximumAge: 60_000 });
});

/** The single consent screen: two switches, one button. Saved as an NDPA consent record on the server. */
export function RidesConsent({ initial, days, compact = false }: { initial: MovementPrefs; days: number; compact?: boolean }) {
  const router = useRouter();
  const [p, setP] = useState(initial.location ? initial : { location: true, motion: true });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [platform, setPlatform] = useState<"android" | "ios" | null>(null);
  useEffect(() => setPlatform(nativePlatform()), []);
  const save = async (next: MovementPrefs) => {
    setBusy(true); setErr(null);
    try {
      if (next.location && !(await askLocation())) { setErr("Allow location for this site in your browser, then try again."); return; }
      if (next.motion && !(await askMotion())) next = { ...next, motion: false };
      const r = await fetch("/api/movement/consent", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(next) });
      if (!r.ok) { setErr("Could not save. Try again."); return; }
      const j = await r.json() as MovementPrefs;
      setP(j);
      nativeSync();
      window.dispatchEvent(new CustomEvent(MOVEMENT_EVENT, { detail: j }));
      router.refresh();
    } finally { setBusy(false); }
  };
  const rows = (
    <div className="divide-y divide-fg/[0.06] overflow-hidden rounded-2xl bg-fg/[0.03] ring-1 ring-fg/[0.06]">
      <label className="flex items-center gap-3 p-4">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-mint/12 text-mint"><MapPin className="h-4 w-4" aria-hidden /></span>
        <span className="min-w-0 flex-1"><b className="block text-sm">Location</b><span className="block text-xs text-snow/55">Needed to notice your rides.</span></span>
        <Switch label="Location" on={p.location} disabled={busy} onChange={(v) => { const n = { location: v, motion: v && p.motion }; setP(n); if (compact || initial.location) void save(n); }} />
      </label>
      <label className="flex items-center gap-3 p-4">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-mint/12 text-mint"><Activity className="h-4 w-4" aria-hidden /></span>
        <span className="min-w-0 flex-1"><b className="block text-sm">Motion</b><span className="block text-xs text-snow/55">Helps tell walking from riding. Optional.</span></span>
        <Switch label="Motion" on={p.motion} disabled={busy || !p.location} onChange={(v) => { const n = { ...p, motion: v }; setP(n); if (compact || initial.location) void save(n); }} />
      </label>
      {platform === "android" && (
        <label className="flex items-center gap-3 p-4">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-mint/12 text-mint"><Wifi className="h-4 w-4" aria-hidden /></span>
          <span className="min-w-0 flex-1"><b className="block text-sm">Wi-Fi nearby</b><span className="block text-xs text-snow/55">Scrambled Wi-Fi IDs make rides more accurate. Optional.</span></span>
          <Switch label="Wi-Fi nearby" on={!!p.wifi} disabled={busy || !p.location} onChange={(v) => { const n = { ...p, wifi: v }; setP(n); if (compact || initial.location) void save(n); }} />
        </label>
      )}
      {platform && (
        <label className="flex items-center gap-3 p-4">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-mint/12 text-mint"><Bluetooth className="h-4 w-4" aria-hidden /></span>
          <span className="min-w-0 flex-1"><b className="block text-sm">Nearby phones</b><span className="block text-xs text-snow/55">Bluetooth spots the driver's phone. IDs change every 15 min.</span></span>
          <Switch label="Nearby phones" on={!!p.nearby} disabled={busy || !p.location} onChange={(v) => { const n = { ...p, nearby: v }; setP(n); if (compact || initial.location) void save(n); }} />
        </label>
      )}
    </div>
  );
  if (compact) return <div className="grid gap-3">{rows}{err && <p role="alert" className="text-xs text-alert">{err}</p>}</div>;
  return (
    <section className="card sc-fade mx-auto max-w-lg overflow-hidden" data-testid="rides-consent">
      <div className="relative overflow-hidden bg-gradient-to-br from-[#0F1E35] to-[#0B1426] p-6 text-[#F4F6F8]">
        <div className="pointer-events-none absolute -right-14 -top-14 h-44 w-44 rounded-full bg-mint/20 blur-3xl" aria-hidden />
        <span className="grid h-11 w-11 place-items-center rounded-2xl bg-mint/15 text-mint ring-1 ring-mint/30"><Route className="h-5 w-5" aria-hidden /></span>
        <h2 className="mt-4 text-xl font-semibold">Remember my rides</h2>
        <p className="mt-1 text-sm text-white/65">We notice your rides and keep them here, so you can reach the driver later.</p>
      </div>
      <div className="grid gap-4 p-5">
        {rows}
        <p className="flex items-start gap-2 text-xs text-snow/55"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-mint" aria-hidden /><span>Kept {days} days, only for you. Turn off or delete anytime (NDPA 2023).</span></p>
        {err && <p role="alert" className="text-xs text-alert">{err}</p>}
        <button type="button" className="btn btn-mint w-full py-3" disabled={busy || !p.location} onClick={() => save(p)} data-testid="rides-turn-on">{busy ? "Saving…" : "Turn on"}</button>
      </div>
    </section>
  );
}

/* ---------------- Mini map ---------------- */

export function MiniRoute({ path, className = "" }: { path: [number, number][]; className?: string }) {
  const d = useMemo(() => {
    if (path.length < 2) return null;
    const lons = path.map((p) => p[0]), lats = path.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...lons), Math.max(...lons), Math.min(...lats), Math.max(...lats)];
    const kx = Math.cos(((y0 + y1) / 2) * Math.PI / 180), w = Math.max((x1 - x0) * kx, 1e-6), h = Math.max(y1 - y0, 1e-6), s = 80 / Math.max(w, h * 1.2);
    const pts = path.map(([x, y]) => [8 + ((x - x0) * kx * s) + (80 - w * s) / 2, 6 + (60 - (y - y0) * s) - (60 - h * s) / 2]);
    return { line: pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" "), a: pts[0], b: pts[pts.length - 1] };
  }, [path]);
  return (
    <svg viewBox="0 0 96 72" className={`shrink-0 rounded-xl bg-fg/[0.04] ring-1 ring-fg/[0.06] ${className}`} aria-hidden>
      <defs><pattern id="sc-grid" width="12" height="12" patternUnits="userSpaceOnUse"><path d="M12 0H0V12" fill="none" stroke="currentColor" strokeOpacity=".06" /></pattern></defs>
      <rect width="96" height="72" fill="url(#sc-grid)" className="text-snow" />
      {d && <>
        <path d={d.line} fill="none" stroke="var(--color-mint)" strokeOpacity=".25" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
        <path d={d.line} fill="none" stroke="var(--color-mint)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={d.a[0]} cy={d.a[1]} r="3.2" fill="var(--sc-surface)" stroke="var(--color-mint)" strokeWidth="1.8" />
        <circle cx={d.b[0]} cy={d.b[1]} r="3.6" fill="var(--color-mint)" />
      </>}
    </svg>
  );
}

/* ---------------- Ride list ---------------- */

const MODE: Record<string, { text: string; cls: string }> = {
  passenger: { text: "Passenger", cls: "bg-mint/12 text-mint" },
  driving: { text: "Driving", cls: "bg-sky-400/15 text-sky-500" },
  ride: { text: "Ride", cls: "bg-fg/8 text-snow/70" },
};
const initials = (n: string) => n.slice(0, 1).toUpperCase();

export function RideList({ rides }: { rides: RideView[] }) {
  const groups = useMemo(() => {
    const m = new Map<string, RideView[]>();
    for (const r of rides) { const k = dayKey(r.startedAt); m.set(k, [...(m.get(k) ?? []), r]); }
    return [...m.entries()];
  }, [rides]);
  const [lostFor, setLostFor] = useState<RideView | null>(null);
  return (
    <div className="grid gap-6" data-testid="ride-list">
      {groups.map(([k, list]) => (
        <section key={k}>
          <h2 className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-[.1em] text-snow/45">{dayLabel(k)}</h2>
          <ol className="grid gap-3">{list.map((r) => <RideCard key={r.id} r={r} onLost={() => setLostFor(r)} />)}</ol>
        </section>
      ))}
      {lostFor && <LostSheet ride={lostFor} onClose={() => setLostFor(null)} />}
    </div>
  );
}

function RideCard({ r, onLost }: { r: RideView; onLost: () => void }) {
  const [pending, start] = useTransition();
  const [menu, setMenu] = useState(false);
  const mode = MODE[r.mode] ?? MODE.ride;
  const m = r.match;
  const run = (fn: () => Promise<unknown>) => start(async () => { await fn(); setMenu(false); });
  return (
    <li className={`card sc-fade overflow-hidden transition-opacity ${pending ? "opacity-60" : ""}`} data-testid="ride-card">
      <div className="flex gap-3 p-4">
        <MiniRoute path={r.path} className="h-[72px] w-24" />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-xs text-snow/55 tabular">
            <span>{hm(r.startedAt)}{r.open ? " · now" : ` – ${hm(r.endedAt)}`}</span><span aria-hidden>·</span><span>{km(r.distanceM)}</span>
            {r.stops > 0 && <><span aria-hidden>·</span><span>{r.stops} {r.stops === 1 ? "stop" : "stops"}</span></>}
            {r.open && <span className="ml-auto inline-flex items-center gap-1 text-mint"><span className="h-1.5 w-1.5 rounded-full bg-mint pulse" />Moving</span>}
          </p>
          <p className="mt-1 truncate font-semibold">{r.from}<span className="mx-1.5 text-mint" aria-hidden>→</span>{r.to ?? "On the way"}</p>
          <span className={`pill mt-1.5 ${mode.cls}`}>{mode.text}</span>
        </div>
        <div className="relative">
          <button type="button" aria-label="More" aria-expanded={menu} onClick={() => setMenu((x) => !x)} className="grid h-8 w-8 place-items-center rounded-full text-snow/50 hover:bg-fg/10"><MoreHorizontal className="h-4 w-4" /></button>
          {menu && (
            <div className="sc-fade absolute right-0 top-9 z-20 w-48 overflow-hidden rounded-xl bg-[var(--sc-surface)] text-sm shadow-[0_12px_32px_rgba(0,0,0,.28)] ring-1 ring-fg/10" role="menu">
              {r.mode !== "driving" && <button role="menuitem" className="block w-full px-3 py-2 text-left hover:bg-fg/5" onClick={() => run(() => changeRideMode(r.id, "driving"))}>I was driving</button>}
              {r.mode !== "passenger" && <button role="menuitem" className="block w-full px-3 py-2 text-left hover:bg-fg/5" onClick={() => run(() => changeRideMode(r.id, "passenger"))}>I was a passenger</button>}
              <button role="menuitem" className="block w-full px-3 py-2 text-left text-alert hover:bg-alert/5" onClick={() => run(() => hideMyRide(r.id))}>Hide this ride</button>
            </div>
          )}
        </div>
      </div>
      {m && (
        <div className="flex items-center gap-3 border-t border-fg/[0.06] px-4 py-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-mint/30 to-mint/10 text-sm font-semibold text-mint ring-1 ring-mint/25">{initials(m.driverFirst)}</span>
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 text-sm"><b className="truncate">{m.driverFirst}</b>{m.plate && <span className="rounded-md bg-fg/8 px-1.5 py-0.5 font-mono text-[11px] font-semibold tracking-wide">{m.plate}</span>}
              {m.status === "confirmed" ? <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-mint"><BadgeCheck className="h-3.5 w-3.5" aria-hidden />Confirmed</span> : <span className="pill bg-amber/15 text-amber" data-testid="unconfirmed">Unconfirmed</span>}</p>
            <p className="truncate text-xs text-snow/50">{[m.vehicle, m.operator, `together ${m.matchedKm} km`].filter(Boolean).join(" · ")}</p>
          </div>
        </div>
      )}
      {m?.status === "unconfirmed" && !r.open && (
        <div className="flex items-center gap-2 px-4 pb-3 text-xs" data-testid="match-chip">
          <span className="min-w-0 flex-1 truncate text-snow/60">Rode with {m.plate ?? m.driverFirst} · Is this right?</span>
          <button type="button" className="inline-flex items-center gap-1 rounded-full bg-mint/12 px-2.5 py-1 font-semibold text-mint hover:bg-mint/20" disabled={pending} onClick={() => run(() => confirmRide(r.id, true))}><Check className="h-3 w-3" aria-hidden />Yes</button>
          <button type="button" className="inline-flex items-center gap-1 rounded-full bg-fg/6 px-2.5 py-1 font-semibold text-snow/70 hover:bg-fg/10" disabled={pending} onClick={() => run(() => confirmRide(r.id, false))}><X className="h-3 w-3" aria-hidden />No</button>
        </div>
      )}
      {(r.canReport || r.lost) && (
        <div className="border-t border-fg/[0.06]">
          {r.lost ? (
            <Link href={`/rides/lost/${r.lost.id}`} className="flex items-center gap-2 px-4 py-3 text-sm font-semibold hover:bg-fg/[0.03]"><Package className="h-4 w-4 text-mint" aria-hidden />Left item request<ChevronRight className="ml-auto h-4 w-4 text-snow/40" aria-hidden /></Link>
          ) : (
            <button type="button" onClick={onLost} className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold hover:bg-fg/[0.03]" data-testid="left-something"><Package className="h-4 w-4 text-mint" aria-hidden />I left something<ChevronRight className="ml-auto h-4 w-4 text-snow/40" aria-hidden /></button>
          )}
        </div>
      )}
    </li>
  );
}

/* ---------------- Left something ---------------- */

function LostSheet({ ride, onClose }: { ride: RideView; onClose: () => void }) {
  const router = useRouter();
  const [item, setItem] = useState(""); const [details, setDetails] = useState("");
  const [photo, setPhoto] = useState<{ id: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const first = ride.match?.driverFirst ?? "The driver";
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", k); box.current?.querySelector("input")?.focus();
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  const upload = async (f: File) => {
    setErr(null); const fd = new FormData(); fd.set("file", f);
    const r = await fetch("/api/lost/photo", { method: "POST", body: fd }); const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.id) { setErr(j.error ?? "Could not add the photo."); return; }
    setPhoto({ id: j.id, url: URL.createObjectURL(f) });
  };
  const send = async () => {
    setBusy(true); setErr(null);
    const r = await reportLostItem(ride.id, item, details, photo?.id ?? null);
    setBusy(false);
    if (r.error || !r.id) { setErr(r.error ?? "Could not send."); return; }
    router.push(`/rides/lost/${r.id}`);
  };
  return (
    <div className="fixed inset-0 z-[70] grid items-end bg-black/45 backdrop-blur-[2px] sm:place-items-center" onClick={onClose} role="presentation">
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby="lost-title" onClick={(e) => e.stopPropagation()}
        className="sc-slide w-full rounded-t-3xl bg-[var(--sc-surface)] p-5 shadow-[0_-12px_40px_rgba(0,0,0,.35)] ring-1 ring-fg/10 sm:max-w-md sm:rounded-3xl">
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-fg/15 sm:hidden" aria-hidden />
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-2xl bg-mint/12 text-mint"><Package className="h-5 w-5" aria-hidden /></span>
          <div className="min-w-0 flex-1">
            <h2 id="lost-title" className="text-lg font-semibold">I left something</h2>
            <p className="text-xs text-snow/55">{first}{ride.match?.plate ? ` · ${ride.match.plate}` : ""} · {hm(ride.startedAt)}</p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="grid h-8 w-8 place-items-center rounded-full text-snow/60 hover:bg-fg/10"><X className="h-4 w-4" /></button>
        </div>
        <div className="mt-4 grid gap-3">
          <input value={item} onChange={(e) => setItem(e.target.value)} maxLength={120} placeholder="What did you leave? e.g. black backpack" className="dark-field py-3" aria-label="What did you leave?" />
          <textarea value={details} onChange={(e) => setDetails(e.target.value)} maxLength={600} rows={2} placeholder="Anything that helps (optional)" className="dark-field resize-none" aria-label="Details" />
          <label className="flex cursor-pointer items-center gap-3 rounded-xl bg-fg/[0.04] p-3 text-sm ring-1 ring-fg/[0.06] hover:bg-fg/[0.07]">
            {photo ? <img src={photo.url} alt="" className="h-10 w-10 rounded-lg object-cover" /> : <span className="grid h-10 w-10 place-items-center rounded-lg bg-fg/8 text-snow/60"><Camera className="h-4 w-4" aria-hidden /></span>}
            <span className="flex-1">{photo ? "Photo added" : "Add a photo (optional)"}</span>
            <input type="file" accept="image/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }} />
          </label>
          {err && <p role="alert" className="text-xs text-alert">{err}</p>}
          <button type="button" className="btn btn-mint w-full py-3" disabled={busy || item.trim().length < 2} onClick={send} data-testid="lost-send">{busy ? "Sending…" : `Send to ${first}`}</button>
          <p className="text-center text-[11px] text-snow/45">Your number stays hidden. {first} can reply here.</p>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Settings (progressive) ---------------- */

export function RidesSettings({ prefs, days }: { prefs: MovementPrefs; days: number }) {
  const router = useRouter();
  const [sure, setSure] = useState(false);
  const [pending, start] = useTransition();
  return (
    <details className="card group overflow-hidden" data-testid="rides-settings">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-semibold">
        <Car className="h-4 w-4 text-mint" aria-hidden />Ride memory settings<ChevronRight className="ml-auto h-4 w-4 text-snow/40 transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden />
      </summary>
      <div className="grid gap-3 border-t border-fg/[0.06] p-4">
        <RidesConsent initial={prefs} days={days} compact />
        <p className="text-xs text-snow/50">Rides are kept {days} days. Left-item requests stay with the driver.</p>
        {sure ? (
          <div className="flex items-center gap-2">
            <button type="button" className="btn btn-sm bg-alert text-white" disabled={pending} onClick={() => start(async () => { await deleteMyRides(); setSure(false); router.refresh(); })}>Delete all my rides</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSure(false)}>Cancel</button>
          </div>
        ) : (
          <button type="button" className="inline-flex items-center gap-1.5 self-start text-xs font-semibold text-alert hover:underline" onClick={() => setSure(true)}><Trash2 className="h-3.5 w-3.5" aria-hidden />Delete my ride history</button>
        )}
      </div>
    </details>
  );
}
