/** Super admin and FRSC only: export a watermarked PDF, with a required reason. */
export function ExportPdfForm({ tripId }: { tripId: string }) {
  return (
    <form method="post" action={`/api/trips/${tripId}/manifest.pdf`} className="mt-4 space-y-3 rounded-xl bg-fg/[0.04] p-4 ring-1 ring-fg/10" data-testid="export-pdf">
      <p className="text-sm font-semibold">Export a watermarked PDF</p>
      <p className="text-xs text-snow/60">
        This file will be marked with your name and the time. Only use it when a paper or attached copy is required. The reason is written to the audit log.
      </p>
      <label className="label">Reason for this export
        <textarea name="reason" required minLength={8} maxLength={300} rows={3} className="field mt-1" placeholder="e.g. FRSC checkpoint file for this departure" />
      </label>
      <button className="btn btn-soft">Export watermarked PDF</button>
    </form>
  );
}
