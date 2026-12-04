"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Result, type ActionResult } from "@/components/admin/ActionForm";
import { moveJob, respondJob, shareJobLocation } from "./actions";

type Hospital = { id: string; name: string; phone: string | null; distanceM: number; lat: number; lon: number; verified: boolean };
const NEXT: Record<string, [string, string][]> = { accepted: [["en_route", "On the way"], ["on_scene", "On scene"]], en_route: [["on_scene", "On scene"]], on_scene: [["transporting", "Taking patient to hospital"], ["done", "Done (no transport)"]], transporting: [["done", "Handed over at hospital"]] };
const LIVE = ["accepted", "en_route", "on_scene", "transporting"];

/** One dispatch request: accept/decline, status steps, live location while the job is open, directions and hospitals. */
export function JobActions({ id, status, at, hospitals }: { id: string; status: string; at: [number, number] | null; hospitals: Hospital[] }) {
  const router = useRouter();
  const [res, setRes] = useState<ActionResult>({});
  const [pending, start] = useTransition();
  const [reason, setReason] = useState("");
  const [hosp, setHosp] = useState(hospitals[0]?.name ?? "");
  const [gps, setGps] = useState<string | null>(null);
  const run = (f: () => Promise<ActionResult>) => start(async () => { const r = await f(); setRes(r); if (!r.error) router.refresh(); });

  useEffect(() => {
    if (!LIVE.includes(status) || !("geolocation" in navigator)) return;
    let last = 0;
    const w = navigator.geolocation.watchPosition((p) => {
      if (Date.now() - last < 15_000) return;
      last = Date.now();
      shareJobLocation(id, p.coords.latitude, p.coords.longitude).then((r) => setGps(r.error ? r.error : `Location shared ${new Date().toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" })} WAT`));
    }, () => setGps("Location blocked: the control room cannot see you."), { enableHighAccuracy: true, maximumAge: 10_000 });
    return () => navigator.geolocation.clearWatch(w);
  }, [id, status]);

  return (
    <div className="space-y-2">
      {at && <a className="btn btn-ghost w-full" href={`https://www.google.com/maps/dir/?api=1&destination=${at[1]},${at[0]}&travelmode=driving`} target="_blank" rel="noreferrer">Directions to the scene</a>}
      {status === "requested" && (
        <div className="grid grid-cols-2 gap-2">
          <button className="btn btn-primary" disabled={pending} onClick={() => run(() => respondJob(id, true))} data-testid="job-accept">Accept</button>
          <button className="btn btn-ghost" disabled={pending} onClick={() => run(() => respondJob(id, false, reason || "Not available"))}>Decline</button>
          <input value={reason} onChange={(e) => setReason(e.target.value.slice(0, 120))} placeholder="Reason if you decline" className="col-span-2 rounded-lg bg-fg/5 px-3 py-2 text-sm ring-1 ring-fg/10" />
        </div>
      )}
      {NEXT[status] && (
        <div className="grid gap-2">
          {status === "on_scene" && hospitals.length > 0 && (
            <select value={hosp} onChange={(e) => setHosp(e.target.value)} className="rounded-lg bg-fg/5 px-3 py-2 text-sm ring-1 ring-fg/10">{hospitals.map((h) => <option key={h.id} value={h.name}>{h.name} · {(h.distanceM / 1000).toFixed(1)} km</option>)}</select>
          )}
          {NEXT[status].map(([k, label]) => <button key={k} className="btn btn-primary" disabled={pending} onClick={() => run(() => moveJob(id, k, k === "transporting" ? hosp : undefined))}>{label}</button>)}
        </div>
      )}
      {gps && <p className="text-xs text-snow/50">{gps}</p>}
      <Result s={res} />
    </div>
  );
}
