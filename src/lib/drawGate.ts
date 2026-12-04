import type { Viewer } from "./auth";

/**
 * Drawing tools on the public live map. Signed-out visitors never get them; the super admin always does; other staff only
 * when one of their roles is in the super admin's list (Platform settings → Public map). Default list: empty.
 */
export function canUseLiveDrawTools(v: Viewer | null | undefined, roles: readonly string[]): boolean {
  if (!v) return false;
  if (v.isSuperAdmin) return true;
  return v.memberships.some((m) => roles.includes(m.role));
}
