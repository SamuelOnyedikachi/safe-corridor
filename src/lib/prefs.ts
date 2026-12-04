import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { mergePrefs, parsePrefs, type UserPrefs } from "./theme";

/** Signed-in user's saved preferences (map style / site theme, marker style, message sound). */
export async function getPrefs(userId: string): Promise<UserPrefs> {
  const [u] = await db.select({ prefs: schema.users.prefs }).from(schema.users).where(eq(schema.users.id, userId));
  return parsePrefs(u?.prefs);
}

/** Saves a validated patch; unknown keys and bad values are ignored, so the column never holds junk. */
export async function savePrefs(userId: string, patch: unknown): Promise<UserPrefs> {
  const current = await getPrefs(userId);
  const next = mergePrefs(current, patch);
  await db.update(schema.users).set({ prefs: next as Record<string, unknown> }).where(eq(schema.users.id, userId));
  return next;
}
