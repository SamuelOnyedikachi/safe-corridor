"use client";
import { useState, useTransition } from "react";
import { Radio } from "lucide-react";
import { setAvailable } from "./actions";

export function AvailableSwitch({ available }: { available: boolean }) {
  const [on, setOn] = useState(available);
  const [pending, start] = useTransition();
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 text-sm" data-testid="ambulance-available">
      <span className={`sc-ico ${on ? "tint-mint" : ""}`} aria-hidden><Radio /></span>
      <span className="min-w-0 flex-1"><b className="block font-medium">Available for requests</b><span className="block text-xs text-snow/50">{on ? "The control room can send you requests." : "You are shown as not available."}</span></span>
      <span className="sc-switch"><input type="checkbox" role="switch" aria-checked={on} checked={on} disabled={pending} onChange={(e) => { const x = e.target.checked; setOn(x); start(async () => { await setAvailable(x); }); }} aria-label="Available for requests" /><span /></span>
    </label>
  );
}
