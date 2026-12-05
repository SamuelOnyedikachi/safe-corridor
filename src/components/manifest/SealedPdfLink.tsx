/** In-platform view of a closed (sealed) manifest. PDF download is not offered here. */
export function SealedPdfLink({ tripId, closed, className = "btn btn-primary" }: { tripId: string; closed: boolean; className?: string }) {
  if (!closed) return null;
  return (
    <a className={className} href={`/trips/${tripId}/manifest/sealed`} data-testid="sealed-view">
      View sealed manifest
    </a>
  );
}
