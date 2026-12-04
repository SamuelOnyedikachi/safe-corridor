import Link from "next/link";
import { desc, gte, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { AdminPage, Panel, Field, Badge, Empty, fmtWat } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/ActionForm";
import { aiModels, aiProblems, aiProviderName, getAiSettings, AI_LIMITS } from "@/lib/ai/config";
import { AI_FEATURES, AI_FEATURE_KEYS } from "@/lib/ai/shared";
import { embeddingStats } from "@/lib/ai/embeddings";
import { saveAiSettingsAction } from "./actions";
import { runEmbeddingsAction } from "./run-actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "AI assistance" };

const KIND: Record<string, string> = { vision: "vision model", text: "text model", embed: "embedding model", asr: "speech-to-text", local: "local statistics (no provider call)" };
const NUM_LABEL: Record<keyof typeof AI_LIMITS, string> = {
  perUserPerHour: "AI calls per user per hour", anomalyZ: "Unusual speed: z-score threshold", anomalyMinTrips: "Unusual movement: min. past trips per route",
  anomalyStopMin: "Unusual stop: minutes stopped", hotspotMinIncidents: "Hotspot: min. incidents per cluster", hotspotDays: "Hotspot: days of history",
  hotspotCellKm: "Hotspot: grid cell (km)", settlementZ: "Settlement flags: z-score threshold",
};

/** Super admin: provider status, per-feature switches, guardrail settings and the AI call audit (metadata only). */
export default async function AiAdminPage() {
  const v = await requireViewer((x) => x.isSuperAdmin, "/admin/ai");
  const provider = aiProviderName();
  const models = aiModels();
  const problems = aiProblems();
  const s = await getAiSettings();
  const since = new Date(Date.now() - 7 * 86_400_000);
  const [stats, recent, emb] = await Promise.all([
    db.select({ feature: schema.aiCalls.feature, n: sql<number>`count(*)::int`, ok: sql<number>`count(*) filter (where ${schema.aiCalls.ok})::int`, ms: sql<number>`coalesce(avg(${schema.aiCalls.latencyMs}) filter (where ${schema.aiCalls.ok}), 0)::int`, usd: sql<number>`coalesce(sum(${schema.aiCalls.costUsd}), 0)::float` })
      .from(schema.aiCalls).where(gte(schema.aiCalls.at, since)).groupBy(schema.aiCalls.feature),
    db.select({ c: schema.aiCalls, who: schema.users.displayName }).from(schema.aiCalls).leftJoin(schema.users, sql`${schema.users.id} = ${schema.aiCalls.actorUserId}`).orderBy(desc(schema.aiCalls.at)).limit(50),
    embeddingStats().catch(() => ({ rows: [], pgvector: false })),
  ]);
  const totalUsd = stats.reduce((a, r) => a + Number(r.usd), 0);
  return (
    <AdminPage v={v} active="/admin/ai" title="AI assistance" subtitle="AI only suggests: people confirm anything that changes a manifest, raises an incident or reaches an agency. Manual forms always work."
      actions={<Link href="/admin/settings" className="btn btn-ghost btn-sm">Platform settings</Link>}>
      <Panel title="Provider" right={<Badge tone={provider === "off" ? "mute" : provider === "mock" ? "warn" : "ok"}>{provider === "off" ? "AI off" : provider === "mock" ? "mock (demo)" : "Replicate"}</Badge>}>
        <div className="grid gap-2 text-sm sm:grid-cols-2">
          <p><span className="text-snow/50">Vision / text:</span> <code>{models.vision}</code>{models.text !== models.vision && <> · <code>{models.text}</code></>}</p>
          <p><span className="text-snow/50">Embeddings:</span> <code>{models.embed}</code></p>
          <p><span className="text-snow/50">Speech to text:</span> <code>{models.asr}</code></p>
          <p><span className="text-snow/50">Vector search:</span> {emb.pgvector ? "pgvector" : "real[] + in-app cosine (pgvector not installed)"}</p>
        </div>
        {problems.map((p) => <p key={p} className="mt-2 text-sm text-amber">{p}</p>)}
        {provider === "off" && <p className="mt-2 text-sm text-snow/60">Set <code>AI_PROVIDER=replicate</code> and <code>REPLICATE_API_TOKEN</code> in the server environment (Coolify), redeploy, then run <code>npm run ai:backfill</code>. See docs/ai.md.</p>}
      </Panel>

      <ActionForm action={saveAiSettingsAction} className="grid gap-5">
        <Panel title="Features" hint="Switches take effect within seconds. All are on by default once a provider is set.">
          <div className="grid gap-2 sm:grid-cols-2">
            {AI_FEATURE_KEYS.map((k) => (
              <label key={k} className="flex items-start gap-2 rounded-lg bg-black/20 p-2.5 text-sm">
                <input type="checkbox" name={`f_${k}`} defaultChecked={s.features[k]} className="mt-1" />
                <span><b>{AI_FEATURES[k].label}</b> <span className="text-xs text-snow/45">({KIND[AI_FEATURES[k].kind]})</span><span className="block text-xs text-snow/55">{AI_FEATURES[k].help}</span></span>
              </label>
            ))}
          </div>
        </Panel>
        <Panel title="Guardrails and tuning">
          <label className="mb-3 flex items-start gap-2 text-sm"><input type="checkbox" name="keepIdImages" defaultChecked={s.keepIdImages} className="mt-1" /><span><b>Keep ID photos</b> (encrypted, deleted after the retention period). Default off: ID photos are used once for extraction and dropped; they are never logged.</span></label>
          <div className="grid gap-3 sm:grid-cols-4">
            {(Object.keys(AI_LIMITS) as (keyof typeof AI_LIMITS)[]).map((k) => (
              <Field key={k} label={`${NUM_LABEL[k]} (${AI_LIMITS[k][0]}–${AI_LIMITS[k][1]})`}><input name={k} defaultValue={s[k]} inputMode="numeric" className="dark-field" /></Field>
            ))}
          </div>
        </Panel>
        <div><button className="btn btn-mint">Save AI settings</button></div>
      </ActionForm>

      <Panel title="Embeddings" hint="Parks, operators, vehicles and routes. People are never embedded by the provider." right={<ActionForm action={runEmbeddingsAction} compact><button className="btn btn-ghost btn-sm" disabled={provider === "off"}>Embed changed rows now</button></ActionForm>}>
        {emb.rows.length === 0 ? <Empty>No embeddings yet. Run <code>npm run ai:backfill</code> or press the button.</Empty> : (
          <table className="sc-table"><thead><tr><th>Entity</th><th>Model</th><th>Rows</th><th>Dimensions</th></tr></thead>
            <tbody>{emb.rows.map((r) => <tr key={`${r.entity}-${r.model}`}><td>{r.entity}</td><td><code>{r.model}</code></td><td className="tabular">{r.n}</td><td className="tabular">{r.dim}</td></tr>)}</tbody></table>
        )}
      </Panel>

      <Panel title="Last 7 days" hint={`estimated cost $${totalUsd.toFixed(4)}`}>
        {stats.length === 0 ? <Empty>No AI calls yet.</Empty> : (
          <table className="sc-table"><thead><tr><th>Feature</th><th>Calls</th><th>Succeeded</th><th>Avg latency</th><th>Est. cost (USD)</th></tr></thead>
            <tbody>{stats.map((r) => <tr key={r.feature}><td>{AI_FEATURES[r.feature as keyof typeof AI_FEATURES]?.label ?? r.feature}</td><td className="tabular">{r.n}</td><td className="tabular">{r.ok}</td><td className="tabular">{(r.ms / 1000).toFixed(1)} s</td><td className="tabular">{Number(r.usd).toFixed(4)}</td></tr>)}</tbody></table>
        )}
      </Panel>

      <Panel title="AI call audit" hint="Metadata only: no prompts, images, answers or personal data are stored.">
        {recent.length === 0 ? <Empty>No calls yet.</Empty> : (
          <div className="overflow-x-auto"><table className="sc-table"><thead><tr><th>When (WAT)</th><th>Feature</th><th>Model</th><th>Who</th><th>Result</th><th>Latency</th><th>Cost</th><th>Sent</th></tr></thead>
            <tbody>{recent.map(({ c, who }) => (
              <tr key={c.id}><td className="whitespace-nowrap">{fmtWat(c.at)}</td><td>{AI_FEATURES[c.feature as keyof typeof AI_FEATURES]?.label ?? c.feature}</td><td><code className="text-xs">{c.model ?? "—"}</code></td>
                <td>{who ?? c.actorKind}</td><td>{c.ok ? <Badge tone="ok">ok</Badge> : <Badge tone="warn">{c.error ?? "failed"}</Badge>}</td><td className="tabular">{c.latencyMs != null ? `${(c.latencyMs / 1000).toFixed(1)} s` : "—"}</td>
                <td className="tabular">{c.costUsd != null ? `$${c.costUsd.toFixed(5)}` : "—"}</td><td className="tabular text-xs">{c.inputChars != null ? `${Math.round(c.inputChars / 1000)}k chars` : "—"}</td></tr>
            ))}</tbody></table></div>
        )}
      </Panel>
    </AdminPage>
  );
}
