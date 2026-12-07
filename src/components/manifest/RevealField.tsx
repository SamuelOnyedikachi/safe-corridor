"use client";
import { useState } from "react";

export function RevealField({ tripId, passengerId, field, masked, label }: { tripId: string; passengerId: string; field: string; masked: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const toggle = async () => {
    if (open) { setOpen(false); return; }
    if (value != null) { setOpen(true); return; }
    setPending(true); setErr(null);
    try {
      const r = await fetch(`/api/trips/${tripId}/manifest/reveal`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passengerId, field }) });
      const j = await r.json();
      if (j.ok) { setValue(j.value); setOpen(true); }
      else setErr(j.error ?? "Could not reveal.");
    } finally { setPending(false); }
  };
  const show = open && value != null;
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-1.5">
      <span className="tabular">{show ? value : masked}</span>
      <button type="button" className="inline-flex shrink-0 items-center rounded-md bg-fg/15 px-1.5 py-0.5 text-[11px] font-semibold text-snow ring-1 ring-fg/25 hover:bg-fg/25 disabled:opacity-50" aria-label={show ? `Hide ${label}` : `Show ${label}`} title={show ? `Hide ${label}` : `Show ${label}`} onClick={() => void toggle()} disabled={pending} data-testid={`reveal-${field}`}>
        {show ? "Hide" : pending ? "…" : "Show"}
      </button>
      {err && <span className="text-[11px] text-alert">{err}</span>}
    </span>
  );
}
