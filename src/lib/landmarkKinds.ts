/**
 * Landmark kinds, in the order the "Nearest help" panel lists them, with one uniform 24×24 stroke icon each (same weight,
 * same round caps, drawn on a coloured disc). Pure data: safe to import in client components.
 */
export const LANDMARK_KINDS = {
  police: "Police", frsc: "FRSC", hospital: "Hospital", health: "Health centre", pharmacy: "Pharmacy", fuel: "Fuel station",
  transport: "Motor park / transport", government: "Government", school: "School", church: "Church", mosque: "Mosque", other: "Other",
} as const;
export type LandmarkKind = keyof typeof LANDMARK_KINDS;
export const isLandmarkKind = (k: unknown): k is LandmarkKind => typeof k === "string" && k in LANDMARK_KINDS;

/** Kinds a responder calls first: searched over a wide radius. The rest are reference points (searched nearby only). */
export const HELP_KINDS: readonly LandmarkKind[] = ["police", "frsc", "hospital", "health"];
/** Imported from OSM straight into the review queue (pending) rather than shown at once: health facilities. */
export const REVIEW_FIRST_KINDS: readonly LandmarkKind[] = ["hospital", "health", "pharmacy"];

export const LANDMARK_ICON: Record<LandmarkKind, { path: string; color: string }> = {
  police: { color: "#3B82F6", path: "M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6zM9.5 12l2 2 3.5-4" },
  frsc: { color: "#F59E0B", path: "M4 20l5-16h6l5 16M12 6v2M12 11v2M12 16v2" },
  hospital: { color: "#E5484D", path: "M4 4h16v16H4zM12 8v8M8 12h8" },
  health: { color: "#F472B6", path: "M12 20s-7-4.4-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.6-7 10-7 10zM12 9v5M9.5 11.5h5" },
  pharmacy: { color: "#10B981", path: "M8.5 15.5l7-7a3.5 3.5 0 00-5-5l-7 7a3.5 3.5 0 005 5zM7 7l5 5" },
  fuel: { color: "#A855F7", path: "M5 20V5a1 1 0 011-1h7a1 1 0 011 1v15M4 20h11M7 8h5M14 10h2a2 2 0 012 2v4a1.5 1.5 0 003 0V8l-3-3" },
  transport: { color: "#14B8A6", path: "M5 16V7a3 3 0 013-3h8a3 3 0 013 3v9M5 16h14v2H5zM5 11h14M8 18v2M16 18v2M8 14h.01M16 14h.01" },
  government: { color: "#64748B", path: "M3 10l9-6 9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18" },
  school: { color: "#EAB308", path: "M2 9l10-5 10 5-10 5zM6 11v5c3 2 9 2 12 0v-5M22 9v5" },
  church: { color: "#8B5CF6", path: "M12 2v5M9.5 4.5h5M12 7l-6 5v8h12v-8zM10 20v-4h4v4" },
  mosque: { color: "#22C55E", path: "M12 3c2 2 5 3.5 5 7H7c0-3.5 3-5 5-7zM5 20V10M19 20V10M4 20h16M10 20v-4a2 2 0 014 0v4" },
  other: { color: "#94A3B8", path: "M12 21s-6-5.5-6-11a6 6 0 0112 0c0 5.5-6 11-6 11zM12 12a2 2 0 100-4 2 2 0 000 4z" },
};
