"use client";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, MapPin, Search, X } from "lucide-react";
import { NG_STATES, STATE_LABEL, lgasOf, matchLga, matchState, normKey } from "@/lib/ngGeo";

/** Searchable single-choice list (keyboard and touch friendly). The chosen value is posted in a hidden input. */
function Combo({ name, value, options, label, placeholder, disabled, onChange, legacy, labelFor = (s) => s, testId }: {
  name?: string; value: string; options: string[]; label: string; placeholder: string; disabled?: boolean; onChange: (v: string) => void;
  legacy?: { raw: string; suggestion: string | null } | null; labelFor?: (s: string) => string; testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const list = useMemo(() => {
    const k = normKey(q);
    if (!k) return options;
    const starts = options.filter((o) => normKey(o).startsWith(k) || normKey(labelFor(o)).startsWith(k));
    const has = options.filter((o) => !starts.includes(o) && normKey(labelFor(o)).includes(k));
    return [...starts, ...has];
  }, [q, options, labelFor]);
  useEffect(() => { setHi(0); }, [q, open]);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener("pointerdown", off); return () => removeEventListener("pointerdown", off);
  }, [open]);
  const pick = (v: string) => { onChange(v); setOpen(false); setQ(""); };
  const key = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setHi((h) => Math.min(h + 1, list.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
    else if (e.key === "Enter") { if (open && list[hi]) { e.preventDefault(); pick(list[hi]!); } }
    else if (e.key === "Escape") setOpen(false);
  };
  const shown = value ? labelFor(value) : legacy?.raw ?? "";
  return (
    <div ref={root} className="relative" data-testid={testId}>
      {name && <input type="hidden" name={name} value={value || (legacy?.raw ?? "")} />}
      <button type="button" disabled={disabled} onClick={() => { setOpen((o) => !o); setTimeout(() => input.current?.focus(), 0); }} aria-haspopup="listbox" aria-expanded={open} aria-label={label}
        className={`dark-field flex items-center gap-2 text-left disabled:opacity-50 ${legacy && !value ? "!border-amber/60" : ""}`}>
        <MapPin className="h-3.5 w-3.5 shrink-0 text-snow/40" />
        <span className={`flex-1 truncate ${shown ? "" : "text-snow/40"}`}>{shown || placeholder}</span>
        {value && !disabled && <span role="button" tabIndex={-1} aria-label={`Clear ${label}`} onClick={(e) => { e.stopPropagation(); onChange(""); }} className="rounded p-0.5 text-snow/40 hover:bg-fg/10 hover:text-snow"><X className="h-3.5 w-3.5" /></span>}
        <ChevronDown className={`h-4 w-4 shrink-0 text-snow/45 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="sc-pop absolute inset-x-0 top-[calc(100%+4px)] z-50 overflow-hidden rounded-xl border border-line bg-panel shadow-2xl">
          <div className="flex items-center gap-2 border-b border-line px-2.5 py-2">
            <Search className="h-3.5 w-3.5 text-snow/40" />
            <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={key} placeholder={`Search ${label.toLowerCase()}…`} aria-controls={id}
              className="w-full bg-transparent text-sm outline-none placeholder:text-snow/35" autoComplete="off" />
          </div>
          <ul id={id} role="listbox" aria-label={label} className="max-h-60 overflow-y-auto p-1">
            {list.map((o, i) => (
              <li key={o} role="option" aria-selected={o === value} onPointerEnter={() => setHi(i)} onClick={() => pick(o)}
                className={`flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-sm ${i === hi ? "bg-fg/8" : ""} ${o === value ? "font-semibold text-mint" : ""}`}>
                <span className="truncate">{labelFor(o)}</span>{o === value && <Check className="h-4 w-4" />}
              </li>
            ))}
            {list.length === 0 && <li className="px-2.5 py-2 text-sm text-snow/50">No match. Check the spelling.</li>}
          </ul>
        </div>
      )}
      {legacy && !value && (
        <p className="mt-1 text-[11.5px] text-amber">
          “{legacy.raw}” is not on the official list.{legacy.suggestion && <> Did you mean <button type="button" onClick={() => onChange(legacy.suggestion!)} className="font-semibold underline">{labelFor(legacy.suggestion)}</button>?</>}
        </p>
      )}
    </div>
  );
}

/** One searchable state picker (36 states + FCT). Old free-text values are shown with the closest valid state suggested. */
export function StatePicker({ name = "state", defaultValue, label = "State", onChange, disabled }: { name?: string; defaultValue?: string | null; label?: string; onChange?: (s: string) => void; disabled?: boolean }) {
  const m = matchState(defaultValue);
  const [v, setV] = useState(m.value ?? "");
  const legacy = defaultValue && !m.value ? { raw: defaultValue, suggestion: m.suggestion } : null;
  return <Combo name={name} value={v} options={NG_STATES} label={label} placeholder="Choose a state" labelFor={STATE_LABEL} disabled={disabled} legacy={legacy} testId="state-picker" onChange={(x) => { setV(x); onChange?.(x); }} />;
}

/** State then LGA: the LGA list is limited to the chosen state's LGAs and is cleared when the state changes. */
export function StateLgaPicker({ stateName = "state", lgaName = "lga", defaultState, defaultLga, stacked = false }: { stateName?: string; lgaName?: string; defaultState?: string | null; defaultLga?: string | null; stacked?: boolean }) {
  const ms = matchState(defaultState);
  const [state, setState] = useState(ms.value ?? "");
  const ml = matchLga(ms.value, defaultLga);
  const [lga, setLga] = useState(ml.value ?? "");
  const [lgaLegacy, setLgaLegacy] = useState(defaultLga && !ml.value ? { raw: defaultLga, suggestion: ml.suggestion } : null);
  const stateLegacy = defaultState && !ms.value ? { raw: defaultState, suggestion: ms.suggestion } : null;
  const lgas = useMemo(() => lgasOf(state), [state]);
  return (
    <div className={`grid gap-3 ${stacked ? "" : "sm:grid-cols-2"}`}>
      <label className="block text-xs text-snow/60"><span className="mb-1 block">State</span>
        <Combo name={stateName} value={state} options={NG_STATES} label="State" placeholder="Choose a state" labelFor={STATE_LABEL} legacy={stateLegacy} testId="state-picker"
          onChange={(x) => { setState(x); if (x !== state) { setLga(""); setLgaLegacy(null); } }} />
      </label>
      <label className="block text-xs text-snow/60"><span className="mb-1 block">LGA {state && <span className="text-snow/35">· {lgas.length} in {STATE_LABEL(state)}</span>}</span>
        <Combo name={lgaName} value={lga} options={lgas} label="LGA" placeholder={state ? "Choose an LGA" : "Choose a state first"} disabled={!state} legacy={lgaLegacy} testId="lga-picker" onChange={setLga} />
      </label>
    </div>
  );
}

/** Several states (e.g. an agency's coverage). Posted as a comma-separated list. */
export function StateMultiPicker({ name, defaultValue }: { name: string; defaultValue?: string[] | null }) {
  const init = (defaultValue ?? []).map((s) => matchState(s).value ?? s);
  const [list, setList] = useState<string[]>(init);
  const [k, setK] = useState(0);
  return (
    <div className="grid gap-2">
      <input type="hidden" name={name} value={list.join(",")} />
      {list.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {list.map((s) => { const ok = NG_STATES.includes(s); return (
            <span key={s} className={`pill ${ok ? "bg-mint/15 text-mint" : "bg-amber/15 text-amber"}`} title={ok ? undefined : "Not an official state name"}>
              {STATE_LABEL(s)}<button type="button" aria-label={`Remove ${s}`} onClick={() => setList(list.filter((x) => x !== s))}><X className="h-3 w-3" /></button>
            </span>
          ); })}
        </div>
      )}
      <Combo key={k} value="" options={NG_STATES.filter((s) => !list.includes(s))} label="Add state" placeholder={list.length ? "Add another state" : "Blank = national"} labelFor={STATE_LABEL} onChange={(s) => { if (s) setList([...list, s]); setK(k + 1); }} />
    </div>
  );
}
