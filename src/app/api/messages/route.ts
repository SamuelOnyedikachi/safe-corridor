import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { sameOrigin, requestIp } from "@/lib/net";
import { canMessageTenant, canUseMessages, isDriver, messageTenantIds, replyAsDriver, replyInThread, sendMessage, threadsFor, unreadFor, type MessageScope } from "@/lib/messages";

export const dynamic = "force-dynamic";
const ids = (x: unknown) => (Array.isArray(x) ? x.filter((y): y is string => typeof y === "string").slice(0, 10) : []);

/** Messages hub: my conversations and unread count. */
export async function GET() {
  const v = await getActiveViewer();
  if (!v || !canUseMessages(v)) return NextResponse.json({ ok: false }, { status: 401 });
  const [threads, unread] = await Promise.all([threadsFor(v), unreadFor(v.user.id)]);
  const staffIds = messageTenantIds(v);
  return NextResponse.json({ ok: true, threads, unread, me: v.user.id, canStart: staffIds === null || staffIds.length > 0 || isDriver(v), driver: isDriver(v) && (staffIds?.length ?? 1) === 0 });
}

/** Start a conversation or reply in one. Same permission rules (and audit) as the control room message form. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ ok: false, error: "Bad origin" }, { status: 403 });
  const v = await getActiveViewer();
  if (!v || !canUseMessages(v)) return NextResponse.json({ ok: false, error: "Not allowed." }, { status: 401 });
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b) return NextResponse.json({ ok: false, error: "Bad request" }, { status: 400 });
  const body = typeof b.body === "string" ? b.body : "";
  const att = ids(b.attachmentIds);
  const ip = requestIp(req);
  let r: { ok?: string; error?: string; threadId?: string };
  if (typeof b.threadId === "string" && /^[0-9a-f-]{36}$/i.test(b.threadId)) r = await replyInThread(v, b.threadId, body, att, ip);
  else if (typeof b.tenantId === "string" && canMessageTenant(v, b.tenantId)) {
    const scope = (["driver", "route", "operator"].includes(String(b.scope)) ? b.scope : "driver") as MessageScope;
    r = await sendMessage({ viewer: v, tenantId: b.tenantId, scope, body, toDriverId: typeof b.toDriverId === "string" ? b.toDriverId : null, routeId: typeof b.routeId === "string" ? b.routeId : null, sms: b.sms === true, attachmentIds: att, ip });
  } else if (isDriver(v) && !b.tenantId) r = await replyAsDriver(v.user.id, body, null, null, att);
  else r = { error: "Not allowed for that operator." };
  if (r.error) return NextResponse.json({ ok: false, error: r.error }, { status: 400 });
  return NextResponse.json({ ok: true, message: r.ok, threadId: r.threadId ?? (typeof b.threadId === "string" ? b.threadId : null) });
}
