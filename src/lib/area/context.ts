import type { Viewer } from "@/lib/auth";
import type { CopilotArea } from "@/db/schema";
import { normalizeArea } from "./geometry";
import { queryArea } from "./query";

/**
 * The area note for a chat: the validated shape and a counts-only summary computed with this viewer's own access
 * (no passenger listing, so nothing personal is read or sent to the model).
 */
export async function areaContextFor(v: Viewer, raw: unknown): Promise<{ ok: true; area: CopilotArea } | { ok: false; error: string }> {
  const n = normalizeArea(raw);
  if (!n.ok) return n;
  const r = await queryArea(v, n.area, { withPassengers: false });
  return { ok: true, area: { input: n.area.input, label: n.area.label, size: n.area.size, summary: r.summary } };
}
