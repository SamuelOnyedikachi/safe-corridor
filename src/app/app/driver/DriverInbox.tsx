"use client";
import { useState } from "react";
import { CircleCheck, MessageSquare, Send, TriangleAlert } from "lucide-react";
import { Pagination } from "@/components/ui/Pagination";
import { useClientPaging } from "@/lib/client/pageSize";
import { pageSlice } from "@/lib/paging";

type M = { id: string; body: string; at: string; from: string | null; mine: boolean; ackRequired: boolean; ackedAt: string | null };
const hhmm = (iso: string) => new Intl.DateTimeFormat("en-NG", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(new Date(iso));

export function DriverInbox({ initial }: { initial: M[] }) {
  const [rows, setRows] = useState(initial);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const pg = useClientPaging();
  const win = { page: pg.page, size: pg.size, offset: 0 };
  const ack = async (id: string) => {
    await fetch("/api/driver/messages", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ack: id }) });
    setRows((r) => r.map((m) => (m.id === id ? { ...m, ackedAt: new Date().toISOString() } : m)));
  };
  const send = async () => {
    setBusy(true);
    const r = await fetch("/api/driver/messages", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: text }) });
    setBusy(false);
    if (r.ok) { setRows((x) => [{ id: String(Date.now()), body: text, at: new Date().toISOString(), from: "You", mine: true, ackRequired: false, ackedAt: null }, ...x]); setText(""); }
  };
  return (
    <div className="space-y-3">
      <div className="card flex gap-2 p-2.5">
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Message the control room" aria-label="Message the control room" className="dark-field flex-1 !border-transparent !bg-transparent" />
        <button disabled={busy || !text.trim()} onClick={send} className="btn btn-primary !px-4"><Send className="h-4 w-4" aria-hidden />Send</button>
      </div>
      <ul className="space-y-2.5">
        {pageSlice(rows, win).map((m) => {
          const urgent = m.ackRequired && !m.ackedAt;
          return (
            <li key={m.id} className={`flex ${m.mine ? "justify-end" : ""}`}>
              <div className={`w-full max-w-[92%] rounded-2xl p-3.5 text-sm ring-1 ${urgent ? "bg-alert/12 ring-alert/40" : m.mine ? "rounded-br-md bg-mint/12 ring-mint/20" : "rounded-bl-md bg-[var(--sc-surface)] ring-[var(--sc-border)]"}`}>
                <p className="flex items-center gap-1.5 text-[11px] font-medium text-snow/50">{urgent && <TriangleAlert className="h-3.5 w-3.5 text-alert" aria-hidden />}{m.from} · {hhmm(m.at)} WAT</p>
                <p className="mt-1 leading-snug">{m.body}</p>
                {m.ackRequired && (m.ackedAt ? <p className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-mint"><CircleCheck className="h-3.5 w-3.5" aria-hidden />Acknowledged {hhmm(m.ackedAt)}</p> : <button onClick={() => ack(m.id)} className="btn btn-alert btn-lg mt-3 w-full">Acknowledge</button>)}
              </div>
            </li>
          );
        })}
        {rows.length === 0 && <li className="card flex flex-col items-center px-6 py-9 text-center text-sm text-snow/55"><span className="sc-ico sc-ico-lg mb-3" aria-hidden><MessageSquare /></span>No messages.</li>}
      </ul>
      <Pagination total={rows.length} page={pg.page} size={pg.size} onPage={pg.setPage} onSize={pg.setSize} />
    </div>
  );
}
