"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { BusFront, Check, Loader2, LogOut, MapPin } from "lucide-react";

type Offer = { tripId: string; code: string; origin: string; destination: string; plate: string; tripStatus: string; private: boolean; join: { id: string; status: string; source: string; confirmed: boolean; coMovedM: number } | null };

const here = () => new Promise<{ lat: number; lon: number } | null>((res) => {
  if (!("geolocation" in navigator)) return res(null);
  navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lon: p.coords.longitude }), () => res(null), { enableHighAccuracy: true, timeout: 12_000, maximumAge: 15_000 });
});

/** "You're on SC-xxxx, A to B. Join trip?" Join only near the bus; pending until the bus moves with you; auto links can be confirmed or left. */
export function JoinCards() {
  const [offers, setOffers] = useState<Offer[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<Record<string, string>>({});
  const load = useCallback(() => fetch("/api/joins").then((r) => (r.ok ? r.json() : { offers: [] })).then((j) => setOffers(j.offers ?? [])).catch(() => {}), []);
  useEffect(() => { void load(); }, [load]);
  // While a join is pending or on board, send the phone's position every 30 s so co-movement can be checked.
  const watching = offers.some((o) => o.join && (o.join.status === "pending" || (o.join.status === "on_board" && !o.join.confirmed)));
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => {
    if (!watching) return;
    const tick = async () => {
      const at = await here(); if (!at) return;
      for (const o of offers.filter((x) => x.join && ["pending", "on_board"].includes(x.join.status))) {
        await fetch(`/api/joins/${o.tripId}/ping`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ at }) }).catch(() => null);
      }
      void load();
    };
    timer.current = setInterval(tick, 30_000);
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [watching, offers, load]);
  const act = async (o: Offer, action: "join" | "confirm" | "leave") => {
    setBusy(o.tripId + action);
    const at = action === "join" ? await here() : null;
    const r = await fetch(`/api/joins/${o.tripId}/${action}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ at }) });
    const j = await r.json().catch(() => ({}));
    setMsg((m) => ({ ...m, [o.tripId]: j.error ?? j.ok ?? "" }));
    setBusy(null);
    void load();
  };
  if (!offers.length) return null;
  return (
    <div className="grid gap-2" data-testid="join-cards">
      {offers.map((o) => {
        const st = o.join?.status ?? "offered";
        const pct = Math.min(100, Math.round(((o.join?.coMovedM ?? 0) / 2000) * 100));
        return (
          <section key={o.tripId} className="card sc-fade overflow-hidden p-4">
            <div className="flex items-start gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-mint/12 text-mint ring-1 ring-mint/25"><BusFront className="h-5 w-5" aria-hidden /></span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">You&apos;re on {o.code}, {o.origin} to {o.destination}.</p>
                <p className="mt-0.5 text-xs text-snow/55">
                  {st === "offered" ? "Join trip?" : st === "pending" ? "Pending. Confirms once the bus moves with you." : o.join?.source === "auto" && !o.join.confirmed ? "You seem to be on this bus. Is that right?" : "On board. Live safety is on."}
                </p>
              </div>
            </div>
            {st === "pending" && <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-fg/[0.06]" aria-hidden><div className="h-full rounded-full bg-mint transition-[width] duration-700 motion-reduce:transition-none" style={{ width: `${Math.max(6, pct)}%` }} /></div>}
            <div className="mt-3 flex gap-2">
              {st === "offered" && <button type="button" className="btn btn-mint flex-1" disabled={!!busy} onClick={() => act(o, "join")}>{busy === o.tripId + "join" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <MapPin className="h-4 w-4" aria-hidden />}Join trip</button>}
              {st === "on_board" && o.join?.source === "auto" && !o.join.confirmed && <button type="button" className="btn btn-mint flex-1" disabled={!!busy} onClick={() => act(o, "confirm")}><Check className="h-4 w-4" aria-hidden />Yes, I&apos;m on it</button>}
              {st !== "offered" && <button type="button" className="btn btn-ghost" disabled={!!busy} onClick={() => act(o, "leave")}><LogOut className="h-4 w-4" aria-hidden />Leave</button>}
            </div>
            {msg[o.tripId] && <p role="status" className="mt-2 text-xs text-snow/60">{msg[o.tripId]}</p>}
          </section>
        );
      })}
    </div>
  );
}
