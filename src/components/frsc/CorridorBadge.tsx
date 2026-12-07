/** Small "FRSC 6" badge for trips and alarms on an FRSC critical corridor (always covered). */
export function CorridorBadge({ label, title }: { label: string | null | undefined; title?: string }) {
  if (!label) return null;
  return (
    <span className="pill bg-[#4C8DFF]/15 text-[#4C8DFF] ring-1 ring-inset ring-[#4C8DFF]/25" title={title ?? "FRSC critical corridor · always covered"} data-testid="frsc-badge">
      {label}
    </span>
  );
}
