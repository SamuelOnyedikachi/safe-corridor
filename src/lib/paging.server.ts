import { cookies } from "next/headers";
import type { Viewer } from "./auth";
import { parsePrefs } from "./theme";
import { PAGE_SIZE_COOKIE, clampSize, resolvePaging, type Paging } from "./paging";

/** The page size this visitor chose before: the user's saved preference first, then the cookie, then 25. */
export async function savedPageSize(v: Viewer | null): Promise<number> {
  const fromUser = v ? parsePrefs(v.user.prefs).pageSize : undefined;
  if (fromUser) return fromUser;
  try { return clampSize((await cookies()).get(PAGE_SIZE_COOKIE)?.value); } catch { return clampSize(undefined); }
}

/**
 * Page and size for a server-rendered list: `?page=` and `?size=` from the URL (or `<name>_page` for a second list on the same page),
 * with the remembered size when the URL has none. One call per list.
 */
export async function pagingFor(v: Viewer | null, sp: Record<string, unknown> | undefined, name = ""): Promise<Paging> {
  const s = sp ?? {};
  return resolvePaging({ page: s[name ? `${name}_page` : "page"], size: s.size }, await savedPageSize(v));
}
