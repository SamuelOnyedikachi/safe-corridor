"use client";
import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";

export function RevealField({ tripId, passengerId, field, masked, label }: { tripId: string; passengerId: string; field: string; masked: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const toggle = async () => {
    if (open) { setOpen(false); return; }
    if (value != null) { setOpen(true); return; }
    setPending(true);
    try {
      const r = await fetch(`/api/trips/${tripId}/manifest/reveal`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passengerId, field }) });
      const j = await r.json();
      if (j.ok) { setValue(j.value); setOpen(true); }
    } finally { setPending(false); }
  };
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="tabular">{open && value != null ? value : masked}</span>
      <button type="button" className="rounded-md p-0.5 text-snow/45 hover:bg-fg/10 hover:text-snow" aria-label={open ? `Hide ${label}` : `Show ${label}`} onClick={() => void toggle()} disabled={pending}>
        {open ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
      </button>
    </span>
  );
}
