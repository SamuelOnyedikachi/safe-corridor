import { redirect } from "next/navigation";
import { getViewer, type Viewer } from "./auth";
import { needs2fa } from "./permissions";
import { getSettings } from "./settings";

export async function requireViewer(check?: (v: Viewer) => boolean, next = "/"): Promise<Viewer> {
  const v = await getViewer();
  if (!v) redirect(`/login?next=${encodeURIComponent(next)}`);
  if (v.user.mustChangePassword && !next.startsWith("/account")) redirect(`/account?force=password&next=${encodeURIComponent(next)}`);
  if (!v.user.totpEnabledAt && !next.startsWith("/account") && needs2fa(v) && (await getSettings()).require2fa) redirect(`/account?force=2fa&next=${encodeURIComponent(next)}`);
  if (check && !check(v)) redirect("/forbidden");
  return v;
}

/** Signed-in viewer for API routes and server actions: null while a forced password change or required two-step set-up is pending. */
export async function getActiveViewer(): Promise<Viewer | null> {
  return activeOnly(await getViewer());
}

/** Same gate as getActiveViewer for a viewer resolved elsewhere (bearer token, WebSocket handshake). */
export async function activeOnly(v: Viewer | null): Promise<Viewer | null> {
  if (!v || v.user.mustChangePassword) return null;
  if (!v.user.totpEnabledAt && needs2fa(v) && (await getSettings()).require2fa) return null;
  return v;
}
