"use client";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BadgeCheck, Fingerprint, PhoneCall, Smartphone } from "lucide-react";
import type { LevelBadge, ManifestRowView } from "@/lib/manifestRows";

type Revealed = { name: string; phone: string; nin: string; nokName: string; nokPhone: string };
const ICON = { L1: PhoneCall, L2: Smartphone, L3: Fingerprint } as const;

/** Hover/focus card for one verification icon. Portalled so the table's scroll box never clips it. */
function LevelIcon({ b }: { b: LevelBadge }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null), tip = useRef<HTMLDivElement>(null);
  const Ic = ICON[b.code];
  useLayoutEffect(() => {
    if (!open || !btn.current || !tip.current) { setPos(null); return; }
    const r = btn.current.getBoundingClientRect(), t = tip.current.getBoundingClientRect();
    const below = r.top - t.height - 10 < 8;
    setPos({ left: Math.min(Math.max(8, r.left + r.width / 2 - t.width / 2), innerWidth - t.width - 8), top: below ? r.bottom + 8 : r.top - t.height - 8 });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    addEventListener("scroll", close, true); addEventListener("resize", close); document.addEventListener("keydown", key);
    return () => { removeEventListener("scroll", close, true); removeEventListener("resize", close); document.removeEventListener("keydown", key); };
  }, [open]);
  const label = `${b.code} ${b.title}: ${b.on ? "verified" : "not verified"}`;
  return (
    <span className="inline-flex" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button ref={btn} type="button" aria-label={label} data-testid={`level-${b.code}`} data-on={b.on ? "true" : "false"} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onClick={() => setOpen((o) => !o)}
        className={`grid h-7 w-7 place-items-center rounded-lg ring-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mint/60 ${b.on ? "bg-mint/15 text-mint ring-mint/40" : "bg-fg/5 text-snow/35 ring-fg/10"}`}>
        <Ic className="h-3.5 w-3.5" aria-hidden />
      </button>
      {open && createPortal(
        <div ref={tip} role="tooltip" style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, visibility: pos ? "visible" : "hidden" }}
          className="fixed z-[90] w-max max-w-[240px] rounded-xl border border-line bg-panel px-3 py-2 text-left text-xs leading-snug text-snow shadow-2xl">
          <span className="flex items-center gap-1 font-semibold"><BadgeCheck className={`h-3.5 w-3.5 ${b.on ? "text-mint" : "text-snow/40"}`} aria-hidden />{b.code} · {b.title}</span>
          <span className="mt-0.5 block text-snow/70">{b.detail}</span>
          <span className="mt-1 block font-medium">{b.on ? "Verified" : "Not verified"}</span>
          {b.when && <span className="block text-snow/70">{b.when}</span>}
          {b.source && <span className="block text-snow/70">{b.source}</span>}
          {b.status && <span className="block text-snow/70">{b.status}</span>}
        </div>, document.body)}
    </span>
  );
}

/**
 * Manifest table used by every role that can open a manifest (staff, driver, FRSC, operator, park). Personal fields
 * arrive masked. "Show all" / "Hide all" and each row's "Show" / "Hide" reveal whole rows through the audited reveal API
 * (one audit entry per passenger). Verified levels stay as L1–L3 icons.
 */
export function ManifestTable({ tripId, rows, top, rowExtra, withPaging = false }: { tripId: string; rows: ManifestRowView[]; top?: ReactNode; rowExtra?: (row: ManifestRowView) => ReactNode; withPaging?: boolean }) {
  void withPaging;
  const [shown, setShown] = useState<Record<string, Revealed>>({});
  const [visible, setVisible] = useState<Set<string>>(new Set());
  const restored = useRef(false);
  const persistReady = useRef(false);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [err, setErr] = useState<string | null>(null);
  const shownRef = useRef(shown); shownRef.current = shown;

  const fetchRows = useCallback(async (ids: string[]) => {
    setBusy((b) => new Set([...b, ...ids])); setErr(null);
    try {
      for (let i = 0; i < ids.length; i += 50) {
        const r = await fetch(`/api/trips/${tripId}/manifest/reveal`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passengerIds: ids.slice(i, i + 50) }) });
        const j = await r.json().catch(() => ({}));
        if (!j.ok) { setErr(j.error ?? "Could not reveal."); return false; }
        setShown((s) => ({ ...s, ...j.rows }));
      }
      return true;
    } finally { setBusy((b) => { const n = new Set(b); ids.forEach((x) => n.delete(x)); return n; }); }
  }, [tripId]);

  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    try {
      const raw = sessionStorage.getItem(`sc.manifest.visible:${tripId}`);
      const ids = raw ? JSON.parse(raw) as string[] : [];
      if (Array.isArray(ids) && ids.length) {
        void fetchRows(ids).then((ok) => { if (ok) setVisible(new Set(ids)); persistReady.current = true; });
      } else persistReady.current = true;
    } catch { persistReady.current = true; }
  }, [tripId, fetchRows]);
  useEffect(() => {
    if (!persistReady.current) return;
    try { sessionStorage.setItem(`sc.manifest.visible:${tripId}`, JSON.stringify([...visible])); } catch { /* ignore */ }
  }, [visible, tripId]);

  const setRows = (ids: string[], on: boolean) => setVisible((v) => { const n = new Set(v); ids.forEach((x) => (on ? n.add(x) : n.delete(x))); return n; });
  const toggleRow = async (id: string) => {
    if (visible.has(id)) { setRows([id], false); return; }
    if (!shownRef.current[id] && !(await fetchRows([id]))) return;
    setRows([id], true);
  };
  const all = rows.length > 0 && rows.every((r) => visible.has(r.id));
  const toggleAll = async () => {
    const ids = rows.map((r) => r.id);
    if (all) { setRows(ids, false); return; }
    const need = ids.filter((x) => !shownRef.current[x]);
    if (need.length && !(await fetchRows(need))) return;
    setRows(ids, true);
  };
  const val = (r: ManifestRowView, f: keyof Revealed) => (visible.has(r.id) && shown[r.id] ? shown[r.id][f] : r.masked[f]);
  const anyBusy = busy.size > 0;

  return (
    <div className="card overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-fg/[.03] text-left text-xs uppercase tracking-wider text-snow/50">
          <tr>
            <th className="p-3">Seat</th><th className="p-3">Passenger</th><th className="p-3">Phone</th><th className="p-3">Next of kin</th><th className="p-3">NIN</th><th className="p-3">Verified</th><th className="p-3">Boarding</th>
            <th className="p-3">
              <button type="button" role="switch" aria-checked={all} aria-label={all ? "Hide all details" : "Show all details"} onClick={() => void toggleAll()} disabled={anyBusy || !rows.length} data-testid="reveal-all"
                className="inline-flex items-center rounded-lg px-2 py-1 text-xs font-semibold normal-case tracking-normal text-snow/80 ring-1 ring-fg/15 hover:bg-fg/10 disabled:opacity-50">
                {all ? "Hide all" : "Show all"}
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          {top}
          {rows.map((r) => {
            const on = visible.has(r.id);
            return (
              <Fragment key={r.id}>
              <tr key={r.id} className="border-t border-fg/5">
                <td className="p-3 font-semibold tabular">{r.seatNo}</td>
                <td className="p-3"><div className="font-semibold tabular" data-testid="pax-name">{val(r, "name")}</div><div className="text-xs text-snow/50">{r.ageBand ?? ""}{r.guardianSeat ? ` · with seat ${r.guardianSeat}` : ""}</div></td>
                <td className="p-3 tabular">{r.hasPhone ? val(r, "phone") : <span className="text-snow/40">no phone</span>}</td>
                <td className="p-3"><div>{val(r, "nokName")} <span className="text-xs text-snow/50">{r.nokRelationship}</span></div><div className="tabular text-snow/70">{val(r, "nokPhone")}</div></td>
                <td className="p-3 tabular">{r.hasNin ? val(r, "nin") : <span className="text-snow/40">—</span>}</td>
                <td className="p-3"><div className="flex items-center gap-1.5" role="group" aria-label="Verification levels">{r.levels.map((b) => <LevelIcon key={b.code} b={b} />)}</div></td>
                <td className="p-3 capitalize">{r.boarding}</td>
                <td className="p-3">
                  <button type="button" onClick={() => void toggleRow(r.id)} disabled={busy.has(r.id)} aria-pressed={on} aria-label={on ? `Hide details for seat ${r.seatNo}` : `Show details for seat ${r.seatNo}`} data-testid="reveal-row"
                    className="inline-flex items-center rounded-lg px-2 py-1 text-xs font-semibold text-snow ring-1 ring-fg/20 hover:bg-fg/20 disabled:opacity-50">
                    {on ? "Hide" : "Show"}
                  </button>
                </td>
              </tr>
              {rowExtra && <tr className="border-t-0"><td colSpan={8} className="px-3 pb-3 pt-0">{rowExtra(r)}</td></tr>}
              </Fragment>
            );
          })}
          {rows.length === 0 && <tr><td colSpan={8} className="p-6 text-center text-snow/50">No passengers recorded.</td></tr>}
        </tbody>
      </table>
      {err && <p className="px-3 pb-2 text-xs text-alert" role="alert">{err}</p>}
    </div>
  );
}
