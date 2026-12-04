import { LANDMARK_ICON, isLandmarkKind } from "@/lib/landmarkKinds";

/** The uniform landmark glyph: a white stroke icon on the kind's coloured disc. */
export function LandmarkIcon({ kind, size = 18 }: { kind: string; size?: number }) {
  const ic = LANDMARK_ICON[isLandmarkKind(kind) ? kind : "other"];
  return (
    <span className="inline-flex shrink-0 items-center justify-center rounded-full" style={{ width: size, height: size, background: ic.color }} aria-hidden>
      <svg viewBox="0 0 24 24" width={size * 0.66} height={size * 0.66} fill="none" stroke="#fff" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round"><path d={ic.path} /></svg>
    </span>
  );
}
