"use server";
import { getActiveViewer } from "@/lib/guard";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { clientIp, type Viewer } from "@/lib/auth";
import { isCentral, tenantIdsWith, OPERATOR_ROLES, agencyIds } from "@/lib/permissions";
import * as inc from "@/lib/incidents";
import { audit } from "@/lib/audit";

/** Operator room of the owning tenant, central room, super admin, or a granted agency may act. */
async function authorize(id: string, opts: { agencyOk?: boolean } = {}): Promise<Viewer> {
  const v = await getActiveViewer();
  if (!v) throw new Error("Unauthorized");
  const [i] = await db.select().from(schema.incidents).where(eq(schema.incidents.id, id));
  if (!i) throw new Error("Not found");
  if (v.isSuperAdmin || isCentral(v) || tenantIdsWith(v, OPERATOR_ROLES).includes(i.tenantId)) return v;
  if (opts.agencyOk && i.agencyTenantId && agencyIds(v).includes(i.agencyTenantId)) return v;
  throw new Error("Forbidden");
}

const done = (id: string) => { revalidatePath(`/incidents/${id}`); revalidatePath("/control"); };

export async function ackIncident(id: string) { const v = await authorize(id, { agencyOk: true }); await inc.acknowledge(id, v.user.id); done(id); }
export async function confirmIncident(id: string, note?: string) { const v = await authorize(id); await inc.confirm(id, v.user.id, note); await audit(v.user.id, "incident_confirm", "incident", id, note ?? null, await clientIp()); done(id); }
export async function falseAlarmIncident(id: string, reason: string) {
  const v = await authorize(id);
  if (reason.trim().length < 4) throw new Error("Give a reason");
  await inc.falseAlarm(id, v.user.id, reason.trim()); done(id);
}
export async function handoffIncident(id: string, agencyTenantId: string, note?: string) {
  const v = await authorize(id);
  await inc.handoff(id, agencyTenantId, v.user.id, note); await audit(v.user.id, "agency_handoff", "incident", id, agencyTenantId, await clientIp()); done(id);
}
export async function closeIncidentAction(id: string, outcome: string) {
  const v = await authorize(id, { agencyOk: true });
  if (outcome.trim().length < 4) throw new Error("Describe the outcome");
  await inc.closeIncident(id, v.user.id, outcome.trim()); done(id);
}
export async function noteIncident(id: string, note: string) {
  const v = await authorize(id, { agencyOk: true });
  if (note.trim()) await inc.addNote(id, v.user.id, note.trim().slice(0, 1000)); done(id);
}
