/** Nigeria's six geopolitical zones, used to group motor parks. */

export const ZONES = ["NC", "NE", "NW", "SE", "SS", "SW"] as const;
export type Zone = (typeof ZONES)[number];
export const ZONE_LABEL: Record<Zone, string> = {
  NC: "North Central", NE: "North East", NW: "North West",
  SE: "South East", SS: "South South", SW: "South West",
};

const STATE_ZONE: Record<string, Zone> = {
  benue: "NC", fct: "NC", "federal capital territory": "NC", abuja: "NC", kogi: "NC", kwara: "NC", nasarawa: "NC", niger: "NC", plateau: "NC",
  adamawa: "NE", bauchi: "NE", borno: "NE", gombe: "NE", taraba: "NE", yobe: "NE",
  jigawa: "NW", kaduna: "NW", kano: "NW", katsina: "NW", kebbi: "NW", sokoto: "NW", zamfara: "NW",
  abia: "SE", anambra: "SE", ebonyi: "SE", enugu: "SE", imo: "SE",
  "akwa ibom": "SS", bayelsa: "SS", "cross river": "SS", delta: "SS", edo: "SS", rivers: "SS",
  ekiti: "SW", lagos: "SW", ogun: "SW", ondo: "SW", osun: "SW", oyo: "SW",
};

const ZONE_ALIASES: Record<string, Zone> = {
  nc: "NC", "north central": "NC", "north-central": "NC",
  ne: "NE", "north east": "NE", "north-east": "NE", northeast: "NE",
  nw: "NW", "north west": "NW", "north-west": "NW", northwest: "NW",
  se: "SE", "south east": "SE", "south-east": "SE", southeast: "SE",
  ss: "SS", "south south": "SS", "south-south": "SS", southsouth: "SS",
  sw: "SW", "south west": "SW", "south-west": "SW", southwest: "SW",
};

export function normalizeState(input: string | null | undefined): string | null {
  const s = String(input ?? "").trim();
  if (!s) return null;
  const k = s.toLowerCase().replace(/[.]/g, "").replace(/\s+/g, " ");
  if (k === "abuja" || k === "fct" || k === "federal capital territory" || k === "fct abuja") return "FCT";
  // Title case each word, keep known short forms.
  return s.replace(/\s+/g, " ").trim().replace(/\b\w/g, (c) => c.toUpperCase()).replace(/^Fct$/i, "FCT");
}

export function zoneFromState(state: string | null | undefined): Zone | null {
  if (!state) return null;
  const k = state.toLowerCase().replace(/[.]/g, "").replace(/\s+/g, " ").trim();
  return STATE_ZONE[k] ?? null;
}

/** Accepts "SW", "south west", or a state name. */
export function parseZone(input: string | null | undefined, state?: string | null): Zone | null {
  const raw = String(input ?? "").toLowerCase().replace(/[_-]/g, " ").replace(/\s+/g, " ").trim();
  if (raw && ZONE_ALIASES[raw]) return ZONE_ALIASES[raw];
  return zoneFromState(state ?? input);
}
