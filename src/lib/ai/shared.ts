/** AI constants shared by server code and client components (no database or secrets here). */

export const AI_FEATURES = {
  ticketSnap: { label: "Ticket snap", help: "Passengers (and clerks) photograph a paper ticket; the vision model reads it and pre-fills the form.", kind: "vision" },
  idSnap: { label: "ID snap at boarding", help: "Clerks photograph a voter card, licence, passport or NIN slip to pre-fill the passenger's name and ID.", kind: "vision" },
  manifestSnap: { label: "Paper manifest snap", help: "Clerks photograph a handwritten park manifest; the model suggests seats for the clerk to confirm. Suggest-only.", kind: "vision" },
  docExpiry: { label: "Document expiry reading", help: "Read the expiry date from an insurance or roadworthiness document in the vehicle form.", kind: "vision" },
  embeddings: { label: "Embeddings and fuzzy matching", help: "Embeds parks, operators, vehicles and routes; suggests matches in ticket snap and CSV import.", kind: "embed" },
  duplicates: { label: "Duplicate detection", help: "Lists likely duplicate passengers, drivers and vehicles. Runs locally; merging is manual and audited.", kind: "local" },
  nlSearch: { label: "Natural-language search", help: "Ask the control room or the audit log in plain words; the model turns it into filters.", kind: "text" },
  triage: { label: "Incident report triage", help: "Classifies free-text or voice reports into type and severity, as a suggestion staff confirm.", kind: "text" },
  voice: { label: "Voice reports (speech to text)", help: "Drivers and passengers can record a report; Whisper transcribes it.", kind: "asr" },
  agencyBrief: { label: "Agency handoff brief", help: "Drafts a short brief for agencies from only what they may see; staff edit and publish it.", kind: "text" },
  routeAnomaly: { label: "Unusual movement advisories", help: "Learns each route's normal speed and stops; raises soft advisories in the control room (never an incident).", kind: "local" },
  hotspots: { label: "Hotspot suggestions", help: "Clusters past incidents to suggest risk corridors and night-only hours for admins to approve.", kind: "local" },
  eta: { label: "Arrival time prediction", help: "Predicts arrival from past journeys on the route. Staff only; the public view stays coarse and delayed.", kind: "local" },
  settlementFlags: { label: "Settlement anomaly flags", help: "Flags unusual cash totals or post-payment cancellations per park in Finance.", kind: "local" },
  copilot: { label: "Staff assistant (overlay)", help: "A floating helper for staff on every page: finds pages and the exact section or field (deep links), explains screens, and answers questions about data the account can already see (operators, delayed trips, incidents, fleet, settlements) with read-only, permission-scoped tools. It only suggests and links; people act. Personal data is masked before it is sent.", kind: "text" },
  facilityClean: { label: "Landmark clean-up suggestions", help: "When hospitals, health centres and other places are imported from OpenStreetMap or a registry, suggests a cleaner name, the facility level, phone numbers found in the source and likely duplicates. Suggest-only: every row waits in the review queue for an admin, and the model never adds a place, a position or a phone number that is not in the source.", kind: "text" },
  assistant: { label: "Passenger assistant", help: "Chat in the passenger app in English, Pidgin, Hausa, Yoruba and Igbo. Answers from the delayed, coarse status only.", kind: "text" },
} as const;
export type AiFeature = keyof typeof AI_FEATURES;
export const AI_FEATURE_KEYS = Object.keys(AI_FEATURES) as AiFeature[];

export const ID_TYPES = ["voter_card", "drivers_licence", "passport", "nin_slip", "other"] as const;
export type IdType = (typeof ID_TYPES)[number];

export const AI_LABEL = "AI suggested, check before saving";

/** Languages the passenger assistant answers in. */
export const ASSISTANT_LANGS = { en: "English", pcm: "Pidgin", ha: "Hausa", yo: "Yoruba", ig: "Igbo" } as const;
export type AssistantLang = keyof typeof ASSISTANT_LANGS;
