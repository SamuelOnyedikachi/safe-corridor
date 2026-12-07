"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Flag, Handshake, Package, Phone, Send, ShieldCheck } from "lucide-react";
import type { LostThread } from "@/lib/lostItems";
import { LOST_STATUS } from "@/lib/lostItems.labels";
import { markLost, reportLostMisuse, sendLostMessage, shareMyNumber } from "@/app/rides/actions";

const TZ = "Africa/Lagos";
const when = (iso: string) => new Intl.DateTimeFormat("en-NG", { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: TZ }).format(new Date(iso));

/** The masked relay: a short thread, plus one clear next step for each side. */
export function LostThreadView({ t }: { t: LostThread }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [panel, setPanel] = useState<null | "handover" | "abuse">(null);
  const [note, setNote] = useState("");
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [t.messages.length]);
  useEffect(() => { if (!t.open) return; const i = setInterval(() => router.refresh(), 20_000); return () => clearInterval(i); }, [t.open, router]);
  const run = (fn: () => Promise<{ error?: string }>, after?: () => void) => start(async () => { setErr(null); const r = await fn(); if (r.error) setErr(r.error); else { after?.(); router.refresh(); } });
  const other = t.role === "reporter" ? t.driverFirst : t.reporterFirst;
  const party = t.role !== "operator";
  return (
    <div className="grid gap-4" data-testid="lost-thread">
      <section className="card overflow-hidden">
        <div className="relative overflow-hidden bg-gradient-to-br from-[#0F1E35] to-[#0B1426] p-5 text-[#F4F6F8]">
          <div className="pointer-events-none absolute -right-14 -top-14 h-40 w-40 rounded-full bg-mint/20 blur-3xl" aria-hidden />
          <div className="flex items-start gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-mint/15 text-mint ring-1 ring-mint/30"><Package className="h-5 w-5" aria-hidden /></span>
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-lg font-semibold">{t.item}</h2>
              <p className="text-xs text-white/60">{t.from && t.to ? `${t.from} → ${t.to} · ` : ""}{when(t.rideAt)} WAT</p>
            </div>
            <span className="pill bg-white/10 text-white/85">{LOST_STATUS[t.status] ?? t.status}</span>
          </div>
          <p className="mt-4 flex flex-wrap items-center gap-2 text-sm text-white/75">
            <span>{t.role === "driver" ? `From ${t.reporterFirst}` : `Driver ${t.driverFirst}`}</span>
            {t.plate && <span className="rounded-md bg-white/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold tracking-wide">{t.plate}</span>}
            {t.vehicle && <span className="text-white/55">{t.vehicle}</span>}
            {t.operator && <span className="text-white/55">· {t.operator}</span>}
          </p>
        </div>
        {t.hasPhoto && <img src={`/api/lost/${t.id}/photo`} alt={`Photo of ${t.item}`} className="max-h-72 w-full bg-fg/5 object-contain" />}
      </section>

      <section className="card p-4">
        <ol className="grid gap-2.5" aria-live="polite">
          {t.messages.map((m) => (
            <li key={m.id} className={`flex ${m.mine ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm shadow-sm ${m.kind === "phone" || m.kind === "handover" ? "bg-mint/12 ring-1 ring-mint/30" : m.kind === "status" ? "bg-fg/5 text-snow/70" : m.mine ? "bg-mint text-[var(--sc-on-mint)]" : "bg-fg/[0.06]"}`}>
                {m.kind === "phone" && <p className="mb-0.5 flex items-center gap-1 text-[11px] font-semibold text-mint"><Phone className="h-3 w-3" aria-hidden />Number shared</p>}
                {m.kind === "phone" && t.role === "reporter" ? <a href={`tel:${m.body}`} className="font-semibold tabular underline">{m.body}</a> : <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                <p className={`mt-0.5 text-[10px] ${m.mine && m.kind === "text" ? "text-[var(--sc-on-mint)]/70" : "text-snow/45"}`}>{m.mine ? "You" : m.who} · {when(m.at)}</p>
              </div>
            </li>
          ))}
        </ol>
        <div ref={end} />
        {party && t.open && (
          <form className="mt-4 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) run(() => sendLostMessage(t.id, text), () => setText("")); }}>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={1} maxLength={600} placeholder={`Message ${other}`} aria-label={`Message ${other}`} className="dark-field min-h-[44px] flex-1 resize-none py-2.5"
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); (e.currentTarget.form as HTMLFormElement).requestSubmit(); } }} />
            <button className="btn btn-mint h-11 w-11 !p-0" aria-label="Send" disabled={pending || !text.trim()}><Send className="h-4 w-4" /></button>
          </form>
        )}
        {err && <p role="alert" className="mt-2 text-xs text-alert">{err}</p>}
        {!t.open && <p className="mt-4 text-center text-xs text-snow/50">This request is closed.</p>}
      </section>

      {party && t.open && (
        <section className="grid gap-2">
          {t.role === "driver" && (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="btn btn-soft" disabled={pending} onClick={() => run(() => shareMyNumber(t.id))}><Phone className="h-4 w-4" aria-hidden />Share my number</button>
              <button type="button" className="btn btn-soft" disabled={pending} onClick={() => setPanel(panel === "handover" ? null : "handover")}><Handshake className="h-4 w-4" aria-hidden />Arrange handover</button>
            </div>
          )}
          {t.role === "reporter" && <button type="button" className="btn btn-mint" disabled={pending} onClick={() => run(() => markLost(t.id, "returned"))}><ShieldCheck className="h-4 w-4" aria-hidden />I got it back</button>}
          {panel === "handover" && (
            <div className="card sc-fade grid gap-2 p-3">
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Where and when? e.g. Ojota park, 6 pm" className="dark-field" aria-label="Handover place and time" />
              <button type="button" className="btn btn-mint" disabled={pending || note.trim().length < 3} onClick={() => run(() => markLost(t.id, "handover", note), () => { setPanel(null); setNote(""); })}>Send handover plan</button>
            </div>
          )}
          <div className="flex items-center justify-between px-1 pt-1 text-xs">
            <button type="button" className="text-snow/55 hover:underline" disabled={pending} onClick={() => run(() => markLost(t.id, "closed"))}>Close request</button>
            <button type="button" className="inline-flex items-center gap-1 text-snow/55 hover:text-alert" onClick={() => setPanel(panel === "abuse" ? null : "abuse")}><Flag className="h-3 w-3" aria-hidden />Report misuse</button>
          </div>
          {panel === "abuse" && (
            <div className="card sc-fade grid gap-2 p-3">
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="What happened? (optional)" className="dark-field" aria-label="What happened" />
              <button type="button" className="btn bg-alert text-white" disabled={pending} onClick={() => run(() => reportLostMisuse(t.id, note), () => setPanel(null))}>Report and close</button>
            </div>
          )}
        </section>
      )}
      {t.abuse && <p className="text-center text-xs text-alert">Reported as misuse by the {t.abuse.by === "reporter" ? "rider" : "driver"}{t.abuse.reason ? `: ${t.abuse.reason}` : "."}</p>}
      <p className="text-center text-[11px] text-snow/40">Phone numbers stay hidden unless the driver shares one. Messages are logged.</p>
    </div>
  );
}
