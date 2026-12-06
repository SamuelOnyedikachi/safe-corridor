import { NextResponse } from "next/server";
import { getViewer, clientIp } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { signOutAllOnThisDevice, signOutUserOnThisDevice, switchToAccount } from "@/lib/deviceSession";
import { homeFor } from "@/lib/permissions";

/** CSRF-safe JSON endpoint. Browser forms should prefer the server actions. Origin must match this host. */
function sameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  if (!origin || !host) return false;
  try { return new URL(origin).host === host; } catch { return false; }
}

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "This request could not be verified." }, { status: 403 });
  const v = await getViewer();
  if (!v) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const body = await req.json().catch(() => ({})) as { action?: string; userId?: string };
  const action = String(body.action ?? "switch");
  const ip = await clientIp();
  if (action === "all") {
    await signOutAllOnThisDevice();
    await audit(v.user.id, "logout", "user", v.user.id, "all accounts on this device", ip);
    return NextResponse.json({ ok: true, home: "/login" });
  }
  if (action === "signout") {
    const userId = String(body.userId ?? v.user.id);
    const r = await signOutUserOnThisDevice(userId);
    await audit(v.user.id, "logout", "user", userId, "this device", ip);
    return NextResponse.json({ ok: true, home: r.home ?? "/login" });
  }
  const userId = String(body.userId ?? "");
  if (!userId) return NextResponse.json({ error: "Pick an account." }, { status: 400 });
  if (userId === v.user.id) return NextResponse.json({ ok: true, home: homeFor(v) });
  const r = await switchToAccount(userId);
  if ("error" in r) return NextResponse.json({ error: r.error }, { status: 400 });
  await audit(v.user.id, "account_switch", "user", userId, "switched on this device", ip);
  return NextResponse.json({ ok: true, home: r.home });
}
