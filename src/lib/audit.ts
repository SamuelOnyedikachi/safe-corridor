import { db, schema } from "@/db";

export async function audit(actorUserId: string | null, action: string, entity: string, entityId?: string | null, reason?: string | null, ip?: string | null) {
  await db.insert(schema.auditLog).values({ actorUserId, action, entity, entityId: entityId ?? null, reason: reason ?? null, ip: ip ?? null });
}
