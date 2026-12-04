"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, FileText, Mic, Paperclip, Plus, Send, Square, Trash2, Volume2, VolumeX, X, MessagesSquare, Play, Pause } from "lucide-react";
import { messages, useMessages } from "./store";
import type { MessageAttachmentMeta } from "@/db/schema";

type Thread = { threadId: string; tenantId: string; tenant: string; with: string; last: string; lastAt: string; unread: number; attachments: number; incidentId: string | null };
type Msg = { id: string; from: string; fromMe: boolean; body: string; at: string; attachments: MessageAttachmentMeta[]; recipients: number; ackRequired: boolean };
type Pending = { key: string; file: File; url: string; kind: "image" | "audio" | "pdf" | "file" };
type Dir = { tenants: { id: string; name: string }[]; drivers: { id: string; tenantId: string; name: string }[]; routes: { id: string; tenantId: string; name: string }[] };

const MAX = 10 * 1024 * 1024;
const kindOf = (f: File): Pending["kind"] => (f.type.startsWith("image/") ? "image" : f.type.startsWith("audio/") ? "audio" : f.type === "application/pdf" ? "pdf" : "file");
const size = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const when = (iso: string) => {
  const d = new Date(iso), now = new Date();
  const same = d.toDateString() === now.toDateString();
  return new Intl.DateTimeFormat("en-NG", same ? { hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" } : { day: "numeric", month: "short", timeZone: "Africa/Lagos" }).format(d);
};
const initials = (n: string) => n.split(/[\s,]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

function AudioChip({ src, label }: { src: string; label?: string }) {
  const a = useRef<HTMLAudioElement>(null);
  const [on, setOn] = useState(false);
  return (
    <span className="inline-flex items-center gap-2 rounded-full bg-fg/8 py-1 pl-1 pr-3 text-xs">
      <button type="button" onClick={() => { if (!a.current) return; if (on) a.current.pause(); else a.current.play().catch(() => {}); }} className="grid h-7 w-7 place-items-center rounded-full bg-mint text-[color:var(--sc-on-mint)]" aria-label={on ? "Pause" : "Play"}>
        {on ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
      </button>
      {label ?? "Voice note"}
      <audio ref={a} src={src} preload="metadata" onPlay={() => setOn(true)} onPause={() => setOn(false)} onEnded={() => setOn(false)} className="hidden" />
    </span>
  );
}

function Attachment({ a }: { a: MessageAttachmentMeta }) {
  const url = `/api/messages/attachments/${a.id}`;
  if (a.kind === "image") return <a href={url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl ring-1 ring-fg/10"><img src={url} alt={a.name} className="max-h-48 w-full object-cover" loading="lazy" /></a>;
  if (a.kind === "audio") return <AudioChip src={url} label={a.name.startsWith("voice-note") ? "Voice note" : a.name} />;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-xl bg-fg/5 p-2 text-xs ring-1 ring-fg/10 hover:bg-fg/10">
      <span className="sc-ico sc-ico-sm tone-sky"><FileText /></span><span className="min-w-0 flex-1 truncate">{a.name}</span><span className="text-snow/45">{size(a.size)}</span>
    </a>
  );
}

/** Voice recorder (MediaRecorder). Record, listen back, then attach or discard. Max 2 minutes. */
function Recorder({ onDone, onCancel }: { onDone: (f: File) => void; onCancel: () => void }) {
  const [state, setState] = useState<"idle" | "rec" | "done" | "error">("idle");
  const [secs, setSecs] = useState(0);
  const [blob, setBlob] = useState<{ file: File; url: string } | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg", "audio/mp4"].find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) ?? "";
      const r = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const parts: Blob[] = [];
      r.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const type = (r.mimeType || "audio/webm").split(";")[0]!;
        const ext = type.includes("ogg") ? "ogg" : type.includes("mp4") ? "m4a" : "webm";
        const file = new File(parts, `voice-note-${Date.now()}.${ext}`, { type });
        setBlob({ file, url: URL.createObjectURL(file) }); setState("done");
      };
      rec.current = r; r.start(250); setState("rec"); setSecs(0);
      timer.current = setInterval(() => setSecs((x) => { if (x + 1 >= 120) stop(); return x + 1; }), 1000);
    } catch { setState("error"); }
  };
  const stop = () => { clearInterval(timer.current); if (rec.current?.state === "recording") rec.current.stop(); };
  useEffect(() => { start(); return () => { clearInterval(timer.current); if (rec.current?.state === "recording") rec.current.stop(); }; /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  return (
    <div className="sc-fade flex items-center gap-2 rounded-xl bg-fg/5 p-2 ring-1 ring-fg/10" data-testid="voice-recorder">
      {state === "rec" && <><span className="relative flex h-3 w-3"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-alert opacity-60" /><span className="relative inline-flex h-3 w-3 rounded-full bg-alert" /></span>
        <span className="text-sm tabular">Recording {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}</span>
        <button type="button" onClick={stop} className="btn btn-sm btn-alert ml-auto"><Square className="h-3.5 w-3.5" />Stop</button></>}
      {state === "done" && blob && <><AudioChip src={blob.url} label={`Voice note · ${secs}s`} /><span className="ml-auto flex gap-1">
        <button type="button" onClick={() => { URL.revokeObjectURL(blob.url); onCancel(); }} className="btn btn-sm btn-ghost" aria-label="Discard voice note"><Trash2 className="h-3.5 w-3.5" /></button>
        <button type="button" onClick={() => onDone(blob.file)} className="btn btn-sm btn-mint">Attach</button></span></>}
      {state === "idle" && <span className="text-sm text-snow/60">Starting microphone…</span>}
      {state === "error" && <><span className="text-sm text-amber">Microphone is blocked or not available.</span><button type="button" onClick={onCancel} className="btn btn-sm btn-ghost ml-auto">Close</button></>}
    </div>
  );
}

function Composer({ onSend, placeholder, busy }: { onSend: (body: string, files: File[]) => Promise<boolean>; placeholder: string; busy?: boolean }) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Pending[]>([]);
  const [rec, setRec] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const add = (list: File[]) => {
    setErr(null);
    const next = [...files];
    for (const f of list) {
      if (next.length >= 5) { setErr("Attach at most 5 files."); break; }
      if (f.size > MAX) { setErr(`${f.name} is larger than 10 MB.`); continue; }
      next.push({ key: `${f.name}-${f.size}-${Math.random()}`, file: f, url: URL.createObjectURL(f), kind: kindOf(f) });
    }
    setFiles(next);
  };
  const remove = (k: string) => setFiles((fs) => { const f = fs.find((x) => x.key === k); if (f) URL.revokeObjectURL(f.url); return fs.filter((x) => x.key !== k); });
  const send = async () => {
    if (sending || (!text.trim() && !files.length)) return;
    setSending(true); setErr(null);
    const ok = await onSend(text, files.map((f) => f.file)).catch(() => false);
    setSending(false);
    if (ok) { files.forEach((f) => URL.revokeObjectURL(f.url)); setFiles([]); setText(""); } else setErr("Not sent. Check the message and try again.");
  };
  return (
    <div className="border-t border-line p-3" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); add([...e.dataTransfer.files]); }}>
      {files.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-2" data-testid="attachment-preview">
          {files.map((f) => (
            <div key={f.key} className="sc-fade group relative">
              {f.kind === "image" ? <img src={f.url} alt={f.file.name} className="h-16 w-16 rounded-lg object-cover ring-1 ring-fg/10" />
                : f.kind === "audio" ? <AudioChip src={f.url} label={f.file.name.startsWith("voice-note") ? "Voice note" : f.file.name} />
                : <div className="flex h-16 w-40 items-center gap-2 rounded-lg bg-fg/5 p-2 text-xs ring-1 ring-fg/10"><span className="sc-ico sc-ico-sm tone-sky"><FileText /></span><span className="min-w-0"><span className="block truncate">{f.file.name}</span><span className="text-snow/45">{size(f.file.size)}</span></span></div>}
              <button type="button" onClick={() => remove(f.key)} aria-label={`Remove ${f.file.name}`} className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-panel text-snow shadow ring-1 ring-line"><X className="h-3 w-3" /></button>
            </div>
          ))}
        </div>
      )}
      {rec && <div className="mb-2"><Recorder onCancel={() => setRec(false)} onDone={(f) => { add([f]); setRec(false); }} /></div>}
      <div className="flex items-end gap-1.5 rounded-2xl bg-fg/5 p-1.5 ring-1 ring-fg/10 focus-within:ring-mint/50">
        <button type="button" onClick={() => input.current?.click()} className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-snow/70 hover:bg-fg/10" aria-label="Attach a file" title="Attach photo, PDF or file"><Paperclip className="h-4 w-4" /></button>
        <input ref={input} type="file" multiple hidden accept="image/*,application/pdf,audio/*,.txt,.csv,.doc,.docx,.xls,.xlsx" onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = ""; }} />
        <textarea value={text} onChange={(e) => setText(e.target.value.slice(0, 1000))} rows={1} placeholder={placeholder} aria-label="Message"
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
          className="max-h-32 min-h-9 flex-1 resize-none bg-transparent px-1 py-2 text-sm outline-none placeholder:text-snow/40" />
        <button type="button" onClick={() => setRec(true)} disabled={rec} className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-snow/70 hover:bg-fg/10 disabled:opacity-40" aria-label="Record a voice note" title="Record a voice note"><Mic className="h-4 w-4" /></button>
        <button type="button" onClick={send} disabled={sending || busy || (!text.trim() && !files.length)} className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-mint text-[color:var(--sc-on-mint)] transition disabled:opacity-40" aria-label="Send"><Send className="h-4 w-4" /></button>
      </div>
      {err && <p className="mt-1.5 text-xs text-alert">{err}</p>}
    </div>
  );
}

async function upload(files: File[]): Promise<string[] | { error: string }> {
  const ids: string[] = [];
  for (const f of files) {
    const fd = new FormData(); fd.append("file", f);
    const r = await fetch("/api/messages/attachments", { method: "POST", body: fd });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) return { error: j.error ?? `Could not upload ${f.name}.` };
    ids.push(j.attachment.id);
  }
  return ids;
}

/** Messages drawer: conversations, a thread view and "new message", all in one place. Lives in the root layout. */
export function MessagesDrawer() {
  const st = useMessages();
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [meta, setMeta] = useState<{ canStart: boolean; driver: boolean }>({ canStart: false, driver: false });
  const [thread, setThread] = useState<{ messages: Msg[]; participants: { id: string; name: string }[] } | null>(null);
  const [view, setView] = useState<"list" | "thread" | "new">("list");
  const [note, setNote] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  const loadList = useCallback(async () => {
    const r = await fetch("/api/messages", { cache: "no-store" }); if (!r.ok) return;
    const j = await r.json(); setThreads(j.threads); setMeta({ canStart: j.canStart, driver: j.driver }); messages.setUnread(j.unread);
  }, []);
  const loadThread = useCallback(async (id: string) => {
    const r = await fetch(`/api/messages/${id}`, { cache: "no-store" }); if (!r.ok) { setThread(null); return; }
    const j = await r.json(); setThread({ messages: j.messages, participants: j.participants }); messages.setUnread(j.unread);
  }, []);

  useEffect(() => { if (st.open) loadList(); }, [st.open, loadList]);
  useEffect(() => { if (st.open && st.threadId) { setView("thread"); loadThread(st.threadId); } }, [st.open, st.threadId, loadThread]);
  useEffect(() => { if (!st.open || !st.tick) return; loadList(); if (st.threadId && (!st.lastThread || st.lastThread === st.threadId)) loadThread(st.threadId); }, [st.tick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [thread]);
  useEffect(() => { if (!st.open) return; const k = (e: KeyboardEvent) => { if (e.key === "Escape") messages.close(); }; addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [st.open]);

  const sendTo = async (payload: Record<string, unknown>, files: File[]) => {
    const ids = files.length ? await upload(files) : [];
    if (!Array.isArray(ids)) { setNote(ids.error); return false; }
    const r = await fetch("/api/messages", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...payload, attachmentIds: ids }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) { setNote(j.error ?? "Not sent."); return false; }
    setNote(null);
    return j.threadId ?? true;
  };

  if (!st.enabled || !st.open) return null;
  const openThread = (id: string) => { messages.setThread(id); setView("thread"); setThread(null); loadThread(id); };
  const back = () => { messages.setThread(null); setView("list"); setThread(null); loadList(); };
  const current = threads?.find((t) => t.threadId === st.threadId);

  return (
    <aside role="dialog" aria-label="Messages" data-testid="messages-drawer" data-sc-avoid="right"
      className="sc-slide fixed bottom-0 right-0 top-14 z-[60] flex w-full flex-col border-l border-line bg-panel/98 text-snow shadow-2xl backdrop-blur sm:w-[400px]" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
      <header className="flex items-center gap-2 border-b border-line px-3 py-2.5">
        {view !== "list" ? <button onClick={back} className="grid h-8 w-8 place-items-center rounded-lg hover:bg-fg/10" aria-label="Back to conversations"><ArrowLeft className="h-4 w-4" /></button> : <span className="sc-ico tone-sky"><MessagesSquare /></span>}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold">{view === "new" ? "New message" : view === "thread" ? current?.with ?? thread?.participants.map((p) => p.name).join(", ") ?? "Conversation" : "Messages"}</h2>
          <p className="truncate text-[11px] text-snow/45">{view === "thread" && current ? current.tenant : st.conn === "off" ? "Connecting…" : `Live · ${st.conn === "ws" ? "WebSocket" : "SSE"}`}</p>
        </div>
        <button onClick={() => messages.setMuted(!st.muted)} className="grid h-8 w-8 place-items-center rounded-lg text-snow/70 hover:bg-fg/10" aria-label={st.muted ? "Turn message sound on" : "Mute message sound"} title={st.muted ? "Sound off" : "Sound on"}>
          {st.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        </button>
        {view === "list" && meta.canStart && <button onClick={() => setView("new")} className="btn btn-sm btn-mint" data-testid="messages-new"><Plus className="h-3.5 w-3.5" />New</button>}
        <button onClick={() => messages.close()} className="grid h-8 w-8 place-items-center rounded-lg text-snow/70 hover:bg-fg/10" aria-label="Close messages"><X className="h-4 w-4" /></button>
      </header>
      {note && <p className="border-b border-line bg-amber/10 px-3 py-2 text-xs text-amber">{note}</p>}

      {view === "list" && (
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {threads === null && <li className="p-6 text-center text-sm text-snow/45">Loading…</li>}
          {threads?.length === 0 && <li className="p-8 text-center text-sm text-snow/50"><span className="sc-ico sc-ico-lg tone-sky mx-auto mb-3"><MessagesSquare /></span>No conversations yet.{meta.canStart && " Start one with New."}</li>}
          {threads?.map((t) => (
            <li key={t.threadId}>
              <button onClick={() => openThread(t.threadId)} className="flex w-full items-start gap-3 border-b border-line/60 px-3 py-3 text-left transition-colors hover:bg-fg/5" data-testid="thread-row">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-sky/30 to-mint/25 text-[11px] font-semibold">{initials(t.with)}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2"><b className={`truncate text-sm ${t.unread ? "" : "font-medium"}`}>{t.with}</b><span className="ml-auto shrink-0 text-[11px] text-snow/45">{when(t.lastAt)}</span></span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-xs text-snow/55"><span className="truncate">{t.attachments ? "📎 " : ""}{t.last}</span>{t.unread > 0 && <span className="ml-auto grid h-[18px] min-w-[18px] place-items-center rounded-full bg-mint px-1 text-[10px] font-semibold text-[color:var(--sc-on-mint)]">{t.unread}</span>}</span>
                  <span className="mt-0.5 block truncate text-[11px] text-snow/35">{t.tenant}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {view === "thread" && st.threadId && (
        <>
          <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
            {!thread && <p className="p-6 text-center text-sm text-snow/45">Loading…</p>}
            {thread?.messages.map((m) => (
              <div key={m.id} className={`sc-fade flex flex-col ${m.fromMe ? "items-end" : "items-start"}`}>
                <div className={`max-w-[85%] space-y-1.5 rounded-2xl px-3 py-2 text-sm ${m.fromMe ? "rounded-br-md bg-mint/15 ring-1 ring-mint/25" : "rounded-bl-md bg-fg/6 ring-1 ring-fg/10"}`}>
                  {!m.fromMe && <p className="text-[11px] font-semibold text-sky">{m.from}</p>}
                  {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                  {m.attachments.map((a) => <Attachment key={a.id} a={a} />)}
                </div>
                <span className="mt-0.5 px-1 text-[10.5px] text-snow/40">{when(m.at)}{m.fromMe && m.recipients > 1 ? ` · to ${m.recipients} drivers` : ""}</span>
              </div>
            ))}
            <div ref={end} />
          </div>
          <Composer placeholder="Write a reply…" onSend={async (body, files) => !!(await sendTo({ threadId: st.threadId, body }, files))} />
        </>
      )}

      {view === "new" && <NewMessage driver={meta.driver} onSend={async (payload, files) => { const r = await sendTo(payload, files); if (r) { if (typeof r === "string") openThread(r); else back(); } return !!r; }} />}
    </aside>
  );
}

function NewMessage({ driver, onSend }: { driver: boolean; onSend: (payload: Record<string, unknown>, files: File[]) => Promise<boolean> }) {
  const [dir, setDir] = useState<Dir | null>(null);
  const [tenantId, setTenantId] = useState("");
  const [scope, setScope] = useState<"driver" | "route" | "operator">("driver");
  const [to, setTo] = useState("");
  const [routeId, setRouteId] = useState("");
  const [sms, setSms] = useState(false);
  useEffect(() => { if (!driver) fetch("/api/messages/directory").then((r) => r.json()).then((j) => { setDir(j); if (j.tenants?.length === 1) setTenantId(j.tenants[0].id); }).catch(() => {}); }, [driver]);
  const drivers = useMemo(() => dir?.drivers.filter((d) => d.tenantId === tenantId) ?? [], [dir, tenantId]);
  const routes = useMemo(() => dir?.routes.filter((d) => d.tenantId === tenantId) ?? [], [dir, tenantId]);
  if (driver) return (
    <div className="flex min-h-0 flex-1 flex-col">
      <p className="flex-1 p-4 text-sm text-snow/60">Your message goes to your operator&apos;s control room.</p>
      <Composer placeholder="Message the control room…" onSend={(body, files) => onSend({ body }, files)} />
    </div>
  );
  const ready = tenantId && (scope === "operator" || (scope === "driver" ? !!to : !!routeId));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid flex-1 content-start gap-3 overflow-y-auto p-4 text-xs text-snow/60">
        <label className="grid gap-1">Operator<select value={tenantId} onChange={(e) => { setTenantId(e.target.value); setTo(""); setRouteId(""); }} className="dark-field" data-testid="new-tenant"><option value="">Choose…</option>{dir?.tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-fg/5 p-1 text-[12px] font-semibold">
          {(["driver", "route", "operator"] as const).map((s) => <button key={s} type="button" onClick={() => setScope(s)} className={`rounded-lg py-1.5 transition ${scope === s ? "bg-panel text-snow shadow ring-1 ring-line" : "text-snow/60"}`}>{s === "driver" ? "One driver" : s === "route" ? "A route" : "All drivers"}</button>)}
        </div>
        {scope === "driver" && <label className="grid gap-1">Driver<select value={to} onChange={(e) => setTo(e.target.value)} className="dark-field" disabled={!tenantId} data-testid="new-driver"><option value="">Choose…</option>{drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}
        {scope === "route" && <label className="grid gap-1">Route<select value={routeId} onChange={(e) => setRouteId(e.target.value)} className="dark-field" disabled={!tenantId}><option value="">Choose…</option>{routes.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}
        <label className="flex items-center gap-2 text-snow/70"><input type="checkbox" checked={sms} onChange={(e) => setSms(e.target.checked)} className="accent-[var(--color-mint)]" />Also send as SMS</label>
        {!ready && <p className="text-snow/40">Choose who gets the message, then write it below.</p>}
      </div>
      <Composer placeholder={ready ? "Write a message…" : "Choose a recipient first"} busy={!ready} onSend={(body, files) => onSend({ tenantId, scope, toDriverId: to || null, routeId: routeId || null, sms, body }, files)} />
    </div>
  );
}
