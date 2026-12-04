"use client";
import { Pagination } from "@/components/ui/Pagination";
import { useClientPaging } from "@/lib/client/pageSize";
import { pageSlice } from "@/lib/paging";
import { InfoTip } from "@/components/ui/Tooltip";
import { useState, useTransition } from "react";
import type { ImportKind, ImportResult } from "@/lib/import/kinds";
import { TEMPLATES } from "@/lib/import/kinds";

export function ImportPanel({ kind, tenantId }: { kind: ImportKind; tenantId?: string }) {
  const t = TEMPLATES[kind];
  const [file, setFile] = useState<File | null>(null);
  const pg = useClientPaging();
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const post = (commit: boolean) => start(async () => {
    setError(null);
    if (!file) { setError("Choose a CSV or Excel file."); return; }
    const fd = new FormData();
    fd.set("kind", kind);
    fd.set("file", file);
    fd.set("dryRun", commit ? "0" : "1");
    if (tenantId) fd.set("tenantId", tenantId);
    const r = await fetch("/api/admin/import", { method: "POST", body: fd });
    const j = await r.json();
    if (!r.ok) { setError(j.error ?? "Import failed."); setResult(null); return; }
    setResult(j as ImportResult);
  });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <a href={`/api/admin/import?kind=${kind}&template=1`} className="btn btn-ghost btn-sm">Download CSV template</a>
        <InfoTip text="Preview first, then commit. Never put passwords or PINs in a file. Each import is audited." doc="admin-settings#import" />
        <input type="file" accept=".csv,.xlsx,.xls,text/csv" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null); }} className="text-sm file:mr-2 file:rounded-md file:border-0 file:bg-fg/10 file:px-3 file:py-1 file:text-snow" />
        <button type="button" className="btn btn-ghost btn-sm" disabled={pending || !file} onClick={() => post(false)}>Preview</button>
      </div>
      {error && <p className="text-sm text-alert">{error}</p>}
      {result && (
        <div className="space-y-2">
          <p className="text-sm text-snow/70">
            {result.dryRun ? "Preview (not saved yet)" : "Saved"}: {result.created} new, {result.updated} updated, {result.skipped} skipped, {result.errors} errors.
          </p>
          {result.temps && result.temps.length > 0 && (
            <div className="rounded-lg bg-amber/15 p-3 text-sm text-amber">
              <p className="font-medium">Temporary passwords, shown once.</p>
              <ul className="mt-2 space-y-1 font-mono text-xs">{result.temps.map((t) => <li key={t.username}>{t.username} · {t.label} · {t.password}</li>)}</ul>
            </div>
          )}
          <div className="max-h-80 overflow-auto text-xs">
            <table className="sc-table w-full">
              <thead><tr><th>Row</th><th>Action</th><th>Key</th><th>Note</th></tr></thead>
              <tbody>
                {pageSlice(result.preview, { page: pg.page, size: pg.size, offset: 0 }).map((r, i) => (
                  <tr key={i} className={r.action === "error" ? "text-alert" : r.action === "update" ? "text-amber" : ""}>
                    <td className="tabular">{r.row}</td><td>{r.action}</td><td>{r.key}</td><td>{r.message ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination total={result.preview.length} page={pg.page} size={pg.size} onPage={pg.setPage} onSize={pg.setSize} />
          {result.dryRun && result.errors === 0 && (result.created + result.updated > 0) && (
            <button type="button" className="btn btn-mint" disabled={pending} onClick={() => post(true)}>Commit import</button>
          )}
          {result.dryRun && result.errors > 0 && (result.created + result.updated > 0) && (
            <button type="button" className="btn btn-mint" disabled={pending} onClick={() => post(true)}>Commit the valid rows only</button>
          )}
        </div>
      )}
    </div>
  );
}
