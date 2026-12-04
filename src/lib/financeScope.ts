import type { Viewer } from "./auth";
import { isFinance, tenantIdsWith } from "./permissions";

/** null = all operators (super admin, finance); otherwise the operator tenants an owner_admin runs. undefined = no access. */
export function financeScope(v: Viewer): string[] | null | undefined {
  if (v.isSuperAdmin || isFinance(v)) return null;
  const own = tenantIdsWith(v, ["owner_admin"]);
  return own.length ? own : undefined;
}
