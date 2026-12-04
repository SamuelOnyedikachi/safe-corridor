"use client";
import { useState, useTransition } from "react";
import { setAvailable } from "./actions";

export function AvailableSwitch({ available }: { available: boolean }) {
  const [on, setOn] = useState(available);
  const [pending, start] = useTransition();
  return (
    <label className="flex items-center justify-between gap-3 text-sm">
      <span><b>Available for requests</b><span className="block text-xs text-snow/50">{on ? "The control room can send you requests." : "You are shown as not available."}</span></span>
      <input type="checkbox" checked={on} disabled={pending} onChange={(e) => { const x = e.target.checked; setOn(x); start(async () => { await setAvailable(x); }); }} className="h-5 w-5 accent-[#3DDC97]" />
    </label>
  );
}
