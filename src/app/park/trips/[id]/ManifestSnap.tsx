"use client";
import { useRef, useState, useTransition } from "react";
import { fileToJpegDataUrl, postJson } from "@/components/ai/client";
import { confirmManifestRows } from "../../actions";

type Row = { seat: number | null; name: string | null; phone: string | null; nokName: string | null; nokPhone: string | null; include?: boolean };

export function ManifestSnap({ tripId, seats, taken }: { tripId: string; seats: number; taken: number[] }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [pending, start] = useTransition();
  async function onFile(f: File | undefined) {
    if (!f) return;
    setBusy(true); setMsg(null); setRows(null);
    try {
      const image = await fileToJpegDataUrl(f);
      const r = await postJson<{ rows?: Row[] }>("/api/ai/manifest", { image, tripId });
      if (!r.ok) { setMsg(r.error ?? "Could not read the photo."); return; }
      setRows((r.rows ?? []).map((x) => ({ ...x, include: !!x.name })));
      setMsg("Check every row, then confirm. Nothing is added until you confirm.");
    } catch { setMsg("Could not read the photo."); }
    finally { setBusy(false); if (input.current) input.current.value = ""; }
  }
  return (
    <div>
      <button type="button" className="btn btn-ink btn-sm" disabled={busy} onClick={() => input.current?.click()}>{busy ? "Reading manifest…" : "Photograph manifest"}</button>
      <input ref={input} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
      {msg && <p className="mt-2 text-sm text-snow/70">{msg}</p>}
      {rows && (
        <form className="mt-3 space-y-2" onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); start(async () => { const r = await confirmManifestRows(tripId, fd); setMsg(r.error ?? r.ok ?? null); if (r.ok) setRows(null); }); }}>
          {rows.map((row, i) => (
            <fieldset key={i} className="grid grid-cols-2 gap-2 rounded-xl bg-fg/[0.03] p-2 ring-1 ring-fg/10 sm:grid-cols-6">
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" name={`inc-${i}`} defaultChecked={row.include} />Add</label>
              <input name={`seat-${i}`} defaultValue={row.seat ?? ""} placeholder="Seat" className="field !py-1" />
              <input name={`name-${i}`} defaultValue={row.name ?? ""} placeholder="Name" className="field !py-1 sm:col-span-2" />
              <input name={`phone-${i}`} defaultValue={row.phone ?? ""} placeholder="Phone" className="field !py-1" />
              <input name={`nokName-${i}`} defaultValue={row.nokName ?? ""} placeholder="Next of kin" className="field !py-1" />
              <input name={`nokPhone-${i}`} defaultValue={row.nokPhone ?? ""} placeholder="NOK phone" className="field !py-1 sm:col-span-2" />
            </fieldset>
          ))}
          <input type="hidden" name="count" value={rows.length} />
          <button className="btn btn-primary" disabled={pending}>{pending ? "Adding…" : "Confirm and add"}</button>
          <p className="text-xs text-snow/50">Seats already taken ({taken.join(", ") || "none"}) will be skipped. Vehicle has {seats} seats.</p>
        </form>
      )}
    </div>
  );
}
