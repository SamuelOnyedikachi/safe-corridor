"use client";
import { useMemo, useState } from "react";
import { ActionForm, type ActionResult } from "@/components/admin/ActionForm";
import { effectiveAttribution, ATTRIBUTION_MAX } from "@/lib/map/attribution";

type Action = (prev: ActionResult, fd: FormData) => Promise<ActionResult>;

/** Super admin: edit the map attribution (HTML allowed, sanitised) with a live preview in the real attribution style. */
export function AttributionEditor({ action, current, fallback }: { action: Action; current: string; fallback: string }) {
  const [text, setText] = useState(current || fallback);
  const preview = useMemo(() => effectiveAttribution(text), [text]);
  return (
    <ActionForm action={action} className="grid gap-3">
      <label className="block text-sm"><span className="mb-1 block text-xs font-semibold text-snow/70">Attribution (HTML: a, b, i, span; links may use target and rel)</span>
        <textarea name="mapAttribution" value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={ATTRIBUTION_MAX} className="dark-field font-mono text-xs" data-testid="attribution-input" spellCheck={false} />
      </label>
      <div>
        <p className="mb-1 text-[11px] uppercase tracking-wider text-snow/45">Preview</p>
        <div className="relative h-10 overflow-hidden rounded-lg bg-fg/5 ring-1 ring-line">
          <div className="maplibregl-ctrl-bottom-right">
            <details className="maplibregl-ctrl maplibregl-ctrl-attrib" open>
              <summary className="maplibregl-ctrl-attrib-button" title="Toggle attribution" aria-label="Toggle attribution" />
              <div className="maplibregl-ctrl-attrib-inner" data-testid="attribution-preview" dangerouslySetInnerHTML={{ __html: preview }} />
            </details>
          </div>
        </div>
        <p className="mt-1 text-[11px] text-snow/45">Scripts, styles, event handlers and other tags are removed when you save.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-mint">Save attribution</button>
        <button className="btn btn-ghost" name="reset" value="1" onClick={() => setText(fallback)}>Reset to default</button>
      </div>
    </ActionForm>
  );
}
