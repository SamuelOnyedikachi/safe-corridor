import { z } from "zod";
import { runAi, extractJson, type AiActor } from "./run";

const row = z.object({
  seat: z.preprocess((v) => { const n = Number(String(v ?? "").replace(/\D/g, "")); return Number.isInteger(n) && n > 0 && n < 200 ? n : null; }, z.number().nullable()).catch(null),
  name: z.preprocess((v) => (v == null ? null : String(v).replace(/\s+/g, " ").trim() || null), z.string().max(80).nullable()).catch(null),
  phone: z.preprocess((v) => (v == null ? null : String(v).replace(/\s+/g, " ").trim() || null), z.string().max(20).nullable()).catch(null),
  nokName: z.preprocess((v) => (v == null ? null : String(v).replace(/\s+/g, " ").trim() || null), z.string().max(80).nullable()).catch(null),
  nokPhone: z.preprocess((v) => (v == null ? null : String(v).replace(/\s+/g, " ").trim() || null), z.string().max(20).nullable()).catch(null),
});
export const ManifestSnapSchema = z.object({ rows: z.array(row).max(80) });
export type ManifestSnapRow = z.infer<typeof row>;

export async function readManifestPhoto(image: string, actor: AiActor) {
  const out = await runAi("manifestSnap", actor, image.length, (prov) => prov.vision({
    task: "manifest",
    system: "You read handwritten or printed Nigerian motor-park passenger manifests from photos. Answer with one JSON object only, no prose. Use null for anything you cannot read clearly. Never guess digits.",
    prompt: "Return JSON { rows: [{ seat (number), name, phone, nokName, nokPhone }] } for every passenger you can read. Skip empty lines. Do not invent names or numbers.",
    image,
    maxTokens: 1200,
  }));
  if (!out.ok) return out;
  const parsed = ManifestSnapSchema.safeParse(extractJson(out.value) ?? {});
  if (!parsed.success) return { ok: false as const, code: "invalid_output", error: "Could not read the photo." };
  const rows = parsed.data.rows.filter((r) => r.name);
  if (!rows.length) return { ok: false as const, code: "nothing_read", error: "No passenger rows could be read." };
  return { ok: true as const, rows, model: out.model };
}
