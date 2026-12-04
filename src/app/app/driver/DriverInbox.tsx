"use client";
import { useState } from "react";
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
      <div className="flex gap-2"><input value={text} onChange={(e) => setText(e.target.value)} placeholder="Message the control room" className="dark-field flex-1" /><button disabled={busy || !text.trim()} onClick={send} className="btn btn-mint">Send</button></div>
      <ul className="space-y-2">
        {pageSlice(rows, win).map((m) => (
          <li key={m.id} className={`rounded-2xl p-3 text-sm ring-1 ${m.ackRequired && !m.ackedAt ? "bg-alert/15 ring-alert/40" : m.mine ? "bg-safe/10 ring-safe/20" : "bg-fg/[0.04] ring-fg/10"}`}>
            <p className="text-xs text-snow/50">{m.from} · {hhmm(m.at)} WAT</p>
            <p className="mt-0.5">{m.body}</p>
            {m.ackRequired && (m.ackedAt ? <p className="mt-1 text-xs text-safe">Acknowledged {hhmm(m.ackedAt)}</p> : <button onClick={() => ack(m.id)} className="btn btn-alert mt-2 w-full">Acknowledge</button>)}
          </li>
        ))}
        {rows.length === 0 && <li className="p-6 text-center text-sm text-snow/50">No messages.</li>}
      </ul>
      <Pagination total={rows.length} page={pg.page} size={pg.size} onPage={pg.setPage} onSize={pg.setSize} />
    </div>
  );
}
