"use client";
import { InfoTip } from "@/components/ui/Tooltip";
import { replayContext } from "@/lib/client/replayStore";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowUpRight, Bot, History, MapPinned, Maximize2, Minus, Pin, PinOff, Plus, Send, ShieldCheck, Sparkles, Trash2, X } from "lucide-react";
import type { CopilotMessage } from "@/db/schema";
import { clampBox, type Box } from "@/lib/ai/copilotShared";
import { flashAnchor } from "@/lib/client/anchor";
import { setCopilot, useCopilot } from "./store";

type Sess = { id: string; title: string; updatedAt: string };
const DEFAULT = (): Box => ({ w: 380, h: 540, x: innerWidth - 380 - 16, y: innerHeight - 540 - 16 });

/** Follows an assistant link inside the app: client navigation (no reload), then scroll to and flash the #anchor. */
function useGo() {
  const router = useRouter();
  const path = usePathname();
  return useCallback((href: string) => {
    const [p, hash] = href.split("#");
    const target = p || path;
    if (target === location.pathname + location.search || target === location.pathname) { if (hash) { history.replaceState(null, "", `#${hash}`); flashAnchor(hash); } return; }
    router.push(href);
    if (hash) flashAnchor(hash);
  }, [router, path]);
}

/** Renders **bold** spans from an answer (nothing else is interpreted; no HTML). */
function Rich({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return <>{parts.map((p, i) => (p.startsWith("**") && p.endsWith("**") ? <b key={i} className="font-semibold">{p.slice(2, -2)}</b> : p))}</>;
}

function Result({ r, go }: { r: NonNullable<CopilotMessage["result"]>; go: (h: string) => void }) {
  const metric = r.kind === "metric";
  const bars = metric && r.bars && r.bars.length > 1 ? r.bars : null;
  const max = bars ? Math.max(...bars, 0) || 1 : 1;
  const series = bars && /^(Day|Week|Month|Hour of day|Day of week)$/.test(r.columns[0] ?? "");
  const scalar = metric && r.columns.length === 1 && r.rows.length === 1;
  return (
    <div className="mt-2 overflow-hidden rounded-xl bg-fg/5 ring-1 ring-fg/10" data-testid="ai-result" data-kind={r.kind ?? "list"}>
      <div className="flex items-baseline gap-2 px-3 pt-2.5"><b className="text-[13px]">{r.title}</b>{!scalar && !series && r.kind !== "error" && <span className="ml-auto rounded-full bg-mint/15 px-2 py-0.5 text-[11px] font-semibold text-mint tabular" title={metric ? "Groups compared" : "Matching records"}>{r.total}</span>}</div>
      {series && (
        <div className="mx-3 mt-2" data-testid="ai-trend">
          <div className="flex h-16 items-end gap-px" aria-hidden>
            {bars!.map((b, i) => <span key={i} className="flex-1 rounded-t-sm bg-violet/60" style={{ height: `${Math.max(2, (b / max) * 100)}%` }} title={`${r.rows[i]?.[0]}: ${r.rows[i]?.[1]}`} />)}
          </div>
          <div className="mt-1 flex justify-between text-[10.5px] text-snow/45"><span>{r.rows[0]?.[0]}</span><span>{r.rows.at(-1)?.[0]}</span></div>
        </div>
      )}
      {scalar ? (
        <p className="px-3 pb-2.5 pt-1 text-2xl font-semibold tabular" data-testid="ai-figure">{r.rows[0]![0]}</p>
      ) : r.rows.length > 0 ? (
        <div className="mt-2 max-h-56 overflow-auto">
          <table className="w-full text-left text-[11.5px]">
            <thead className="sticky top-0 bg-panel/95 text-snow/50"><tr>{r.columns.map((c) => <th key={c} className="whitespace-nowrap px-3 py-1.5 font-medium">{c}</th>)}</tr></thead>
            <tbody>{r.rows.map((row, i) => series && !bars![i] ? null : (
              <tr key={i} className={`border-t border-line/60 ${r.rowLinks?.[i] ? "cursor-pointer hover:bg-fg/5" : ""}`} onClick={() => r.rowLinks?.[i] && go(r.rowLinks[i]!)}>
                {row.map((c, k) => (
                  <td key={k} className={`whitespace-nowrap px-3 py-1.5 ${k === 0 ? "font-medium" : "text-snow/75"} ${k === 1 && bars && !series ? "relative" : ""}`}>
                    {k === 1 && bars && !series && <span aria-hidden className="absolute inset-y-1 left-1.5 rounded bg-mint/15" style={{ width: `${Math.max(4, ((bars[i] ?? 0) / max) * 100)}%`, maxWidth: "calc(100% - 12px)" }} />}
                    <span className="relative tabular">{c}</span>
                  </td>
                ))}
              </tr>))}
            </tbody>
          </table>
        </div>
      ) : <p className="px-3 py-2 text-xs text-snow/50">Nothing to show.</p>}
      {r.total > r.rows.length && <p className="border-t border-line/60 px-3 py-1.5 text-[11px] text-snow/45">{metric ? `Top ${r.rows.length} of ${r.total}.` : `Showing ${r.rows.length} of ${r.total}.`}</p>}
    </div>
  );
}

export function Copilot() {
  const st = useCopilot();
  const go = useGo();
  const [status, setStatus] = useState<{ on: boolean; reason: string | null } | null>(null);
  const [sessions, setSessions] = useState<Sess[]>([]);
  const [suggest, setSuggest] = useState<string[]>([]);
  const [msgs, setMsgs] = useState<CopilotMessage[]>([]);
  const [showSessions, setShowSessions] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [box, setBox] = useState<Box | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ kind: "move" | "size"; sx: number; sy: number; b: Box } | null>(null);

  const loadMeta = useCallback(async () => {
    const r = await fetch("/api/ai/copilot", { cache: "no-store" }); if (!r.ok) return;
    const j = await r.json(); setStatus(j.status); setSessions(j.sessions); setSuggest(j.suggestions);
  }, []);
  const loadSession = useCallback(async (id: string | null) => {
    if (!id) { setMsgs([]); return; }
    const r = await fetch(`/api/ai/copilot/sessions/${id}`, { cache: "no-store" });
    if (!r.ok) { setCopilot({ sessionId: null }); setMsgs([]); return; }
    setMsgs((await r.json()).session.messages);
  }, []);
  useEffect(() => { if (st.open) { loadMeta(); loadSession(st.sessionId); } }, [st.open]); // eslint-disable-line react-hooks/exhaustive-deps
  // Another part of the app can open a chat (Query area → Open in AI chat): follow the store's session.
  const shown = useRef<string | null>(null);
  useEffect(() => { if (st.open && st.sessionId && shown.current !== st.sessionId) { shown.current = st.sessionId; loadSession(st.sessionId); loadMeta(); } if (!st.sessionId) shown.current = null; }, [st.open, st.sessionId, loadSession, loadMeta]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs, busy]);
  useEffect(() => {
    if (!st.open) return;
    const fit = () => setBox(clampBox(st.box ?? DEFAULT(), innerWidth, innerHeight, { w: Math.min(300, innerWidth - 16), h: 320 }));
    fit(); addEventListener("resize", fit); return () => removeEventListener("resize", fit);
  }, [st.open, st.box]);
  useEffect(() => { if (!st.open) return; const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !st.pinned) setCopilot({ open: false }); }; addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [st.open, st.pinned]);

  if (!st.open || !box) return null;
  const mobile = innerWidth < 640;

  const ask = async (q: string) => {
    const m = q.trim(); if (!m || busy) return;
    setText(""); setBusy(true);
    setMsgs((x) => [...x, { role: "user", text: m, at: new Date().toISOString() }]);
    const r = await fetch("/api/ai/copilot", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: st.sessionId, message: m, replay: replayContext() ?? undefined }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (j.off) { setStatus({ on: false, reason: j.error }); return; }
    if (!r.ok || !j.ok) { setMsgs((x) => [...x, { role: "assistant", text: j.error ?? "Not available. Try again shortly.", at: new Date().toISOString(), refused: true }]); return; }
    // Replace the optimistic question with the stored (masked) one.
    setMsgs((x) => [...x.slice(0, -1), j.question, j.answer]);
    if (j.session.id !== st.sessionId) { shown.current = j.session.id; setCopilot({ sessionId: j.session.id }); }
    loadMeta();
  };
  const newChat = () => { setCopilot({ sessionId: null }); setMsgs([]); setShowSessions(false); };
  const del = async (id: string) => {
    await fetch(`/api/ai/copilot/sessions/${id}`, { method: "DELETE" });
    if (id === st.sessionId) newChat();
    loadMeta();
  };
  const start = (kind: "move" | "size") => (e: React.PointerEvent) => {
    if (st.pinned || mobile) return;
    if (kind === "move" && (e.target as HTMLElement).closest("button")) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    gesture.current = { kind, sx: e.clientX, sy: e.clientY, b: box };
  };
  const moveG = (e: React.PointerEvent) => {
    const g = gesture.current; if (!g) return;
    const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
    setBox(clampBox(g.kind === "move" ? { ...g.b, x: g.b.x + dx, y: g.b.y + dy } : { ...g.b, w: g.b.w + dx, h: g.b.h + dy }, innerWidth, innerHeight));
  };
  const endG = () => { if (gesture.current) { gesture.current = null; setCopilot({ box }); } };
  const style = mobile ? { left: 8, right: 8, bottom: 8, top: 72 } : { left: box.x, top: box.y, width: box.w, height: box.h };

  return (
    <section role="dialog" aria-label="Assistant" data-testid="ai-overlay" data-sc-avoid="ai" data-pinned={st.pinned || undefined}
      className={`sc-pop fixed z-[70] flex flex-col overflow-hidden rounded-2xl border border-line bg-panel/97 text-snow shadow-2xl backdrop-blur-md ${st.pinned ? "ring-2 ring-violet/40" : ""}`} style={style}
      onPointerMove={moveG} onPointerUp={endG} onPointerCancel={endG}>
      <header onPointerDown={start("move")} className={`flex select-none items-center gap-2 border-b border-line px-3 py-2 ${st.pinned || mobile ? "" : "cursor-grab active:cursor-grabbing"}`}>
        <span className="sc-ico"><Sparkles /></span>
        <div className="min-w-0 flex-1"><h2 className="truncate text-sm font-semibold">Assistant</h2><p className="truncate text-[10.5px] text-snow/45">{sessions.find((s) => s.id === st.sessionId)?.title ?? "New chat"}</p></div>
        <button onClick={() => setShowSessions((x) => !x)} className={`grid h-7 w-7 place-items-center rounded-lg hover:bg-fg/10 ${showSessions ? "bg-fg/10" : ""}`} aria-label="Chat history" title="Chats" data-testid="ai-sessions"><History className="h-3.5 w-3.5" /></button>
        <button onClick={newChat} className="grid h-7 w-7 place-items-center rounded-lg hover:bg-fg/10" aria-label="New chat" title="New chat" data-testid="ai-new"><Plus className="h-3.5 w-3.5" /></button>
        {!mobile && <button onClick={() => setCopilot({ pinned: !st.pinned, box })} className={`grid h-7 w-7 place-items-center rounded-lg hover:bg-fg/10 ${st.pinned ? "text-violet" : ""}`} aria-pressed={st.pinned} aria-label={st.pinned ? "Unpin" : "Pin here"} title={st.pinned ? "Unpin (allow moving and resizing)" : "Pin at this position and size"} data-testid="ai-pin">{st.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}</button>}
        {!mobile && !st.pinned && <button onClick={() => { const b = clampBox({ w: 440, h: innerHeight - 96, x: innerWidth - 456, y: 80 }, innerWidth, innerHeight); setBox(b); setCopilot({ box: b }); }} className="grid h-7 w-7 place-items-center rounded-lg hover:bg-fg/10" aria-label="Dock to the right" title="Dock right"><Maximize2 className="h-3.5 w-3.5" /></button>}
        <button onClick={() => setCopilot({ open: false })} className="grid h-7 w-7 place-items-center rounded-lg hover:bg-fg/10" aria-label="Minimise the assistant" title="Minimise"><Minus className="h-3.5 w-3.5" /></button>
      </header>

      {showSessions && (
        <div className="sc-fade max-h-[45%] overflow-y-auto border-b border-line bg-deep/40" data-testid="ai-session-list">
          {sessions.length === 0 && <p className="p-3 text-xs text-snow/45">No saved chats yet.</p>}
          {sessions.map((s) => (
            <div key={s.id} className={`group flex items-center gap-2 px-3 py-2 text-xs hover:bg-fg/5 ${s.id === st.sessionId ? "bg-violet/10" : ""}`}>
              <button className="min-w-0 flex-1 truncate text-left" onClick={() => { setCopilot({ sessionId: s.id }); loadSession(s.id); setShowSessions(false); }}>{s.title}</button>
              <span className="shrink-0 text-[10px] text-snow/35">{new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", timeZone: "Africa/Lagos" }).format(new Date(s.updatedAt))}</span>
              <button onClick={() => del(s.id)} className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-snow/50 hover:bg-alert/15 hover:text-alert" aria-label={`Delete chat ${s.title}`}><Trash2 className="h-3 w-3" /></button>
            </div>
          ))}
        </div>
      )}

      {status && !status.on ? (
        <div className="grid flex-1 place-items-center p-6 text-center" data-testid="ai-off">
          <div><span className="sc-ico sc-ico-lg mx-auto mb-3"><Bot /></span><p className="text-sm font-semibold">The assistant is off</p><p className="mt-1 text-xs text-snow/55">{status.reason}</p></div>
        </div>
      ) : (
        <>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3" aria-live="polite">
            {msgs.length === 0 && (
              <div className="sc-fade space-y-3 pt-2">
                <p className="text-sm text-snow/70">Ask where something is or how to do a task.</p>
                <div className="flex flex-wrap gap-1.5">{suggest.map((q) => <button key={q} onClick={() => ask(q)} className="rounded-full bg-fg/5 px-2.5 py-1 text-xs text-snow/75 ring-1 ring-line transition hover:bg-violet/10 hover:text-snow">{q}</button>)}</div>
              </div>
            )}
            {msgs.map((m, i) => m.area ? (
              <div key={i} className="sc-fade flex items-center gap-2 rounded-xl bg-mint/10 px-3 py-2 text-[12.5px] ring-1 ring-mint/25" data-testid="ai-area-chip">
                <MapPinned className="h-4 w-4 shrink-0 text-mint" /><span className="min-w-0"><b className="block truncate font-semibold">{m.area.label}</b><span className="text-snow/55">{m.area.size} · answers limited to this area</span></span>
              </div>
            ) : m.role === "user" ? (
              <div key={i} className="sc-fade flex justify-end"><p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-violet/15 px-3 py-2 text-sm ring-1 ring-violet/25">{m.text}</p></div>
            ) : (
              <div key={i} className="sc-fade max-w-[96%]" data-testid="ai-answer">
                <p className={`whitespace-pre-wrap text-sm leading-relaxed ${m.refused ? "text-amber" : ""}`}><Rich text={m.text} /></p>
                {m.steps && m.steps.length > 0 && <ol className="mt-1.5 list-decimal space-y-0.5 pl-5 text-[12.5px] text-snow/70">{m.steps.map((s) => <li key={s}>{s}</li>)}</ol>}
                {m.result && <Result r={m.result} go={go} />}
                {m.more?.map((r, k) => <Result key={k} r={r} go={go} />)}
                {m.links && m.links.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {m.links.map((l) => (
                      <Link key={l.href} href={l.href} scroll={false} onClick={(e) => { e.preventDefault(); go(l.href); }} data-testid="ai-link"
                        className="inline-flex items-center gap-1 rounded-full bg-mint/12 px-2.5 py-1 text-xs font-medium text-mint ring-1 ring-mint/25 transition hover:bg-mint/20">{l.label}<ArrowUpRight className="h-3 w-3" /></Link>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {busy && <div className="flex gap-1 py-1" aria-label="Thinking"><span className="h-1.5 w-1.5 animate-bounce rounded-full bg-violet [animation-delay:-.2s]" /><span className="h-1.5 w-1.5 animate-bounce rounded-full bg-violet [animation-delay:-.1s]" /><span className="h-1.5 w-1.5 animate-bounce rounded-full bg-violet" /></div>}
            <div ref={end} />
          </div>
          <form onSubmit={(e) => { e.preventDefault(); ask(text); }} className="border-t border-line p-2.5">
            <div className="flex items-end gap-1.5 rounded-xl bg-fg/5 p-1 ring-1 ring-fg/10 focus-within:ring-violet/50">
              <textarea value={text} onChange={(e) => setText(e.target.value.slice(0, 1000))} rows={1} placeholder="Ask the assistant…" aria-label="Question" data-testid="ai-input"
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(text); } }} className="max-h-28 min-h-8 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none placeholder:text-snow/40" />
              <button type="button" onClick={() => ask(text)} disabled={busy || !text.trim()} className="grid h-8 w-8 place-items-center rounded-lg bg-violet text-white disabled:opacity-40" aria-label="Ask"><Send className="h-3.5 w-3.5" /></button>
            </div>
            <p className="mt-1.5 flex items-center gap-1 px-1 text-[10.5px] text-snow/40"><ShieldCheck className="h-3 w-3" />Suggestions only<InfoTip text="I only suggest; you confirm every change. Personal data is masked before anything is sent to the AI provider." doc="ai-assistant#guardrails" /></p>
          </form>
        </>
      )}
      {!st.pinned && !mobile && <span onPointerDown={start("size")} className="absolute bottom-0 right-0 h-4 w-4 cursor-se-resize" aria-hidden><svg viewBox="0 0 16 16" className="h-4 w-4 text-snow/30"><path d="M14 6v8H6M14 10v4h-4" fill="none" stroke="currentColor" strokeWidth="1" /></svg></span>}
      <button onClick={() => setCopilot({ open: false })} className="sr-only" aria-label="Close the assistant"><X /></button>
    </section>
  );
}
