"use client";
import { useEffect } from "react";
import { MessagesSquare } from "lucide-react";
import { messages, useMessages } from "./store";

/** Top-bar messages icon with a live unread badge. Opens the messages drawer (which stays open across pages). */
export function MessagesButton({ enabled, glass = false }: { enabled: boolean; glass?: boolean }) {
  const st = useMessages();
  useEffect(() => { if (enabled) messages.enable(); }, [enabled]);
  if (!enabled || !st.enabled) return null;
  const n = st.unread;
  return (
    <button type="button" onClick={() => messages.toggle()} aria-label={n ? `Messages, ${n} unread` : "Messages"} aria-expanded={st.open} title="Messages" data-testid="messages-button"
      className={`relative grid place-items-center transition-colors ${glass ? "sc-glass h-11 w-11 rounded-2xl ring-1 ring-fg/10" : "h-9 w-9 rounded-xl"} ${st.open ? "bg-fg/10" : "hover:bg-fg/5"}`}>
      <span className="sc-ico tone-sky"><MessagesSquare /></span>
      {n > 0 && <span key={n} className="sc-badge absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-alert px-1 text-[10px] font-semibold leading-none text-white ring-2 ring-night" data-testid="messages-badge">{n > 99 ? "99+" : n}</span>}
    </button>
  );
}
