import { getActiveViewer } from "./guard";
import { canUseApp, type AppSlug } from "./apps";
import type { Viewer } from "./auth";

export type AppGate = { kind: "login" } | { kind: "wrong"; v: Viewer } | { kind: "ok"; v: Viewer };

export async function gateApp(slug: AppSlug): Promise<AppGate> {
  const v = await getActiveViewer();
  if (!v) return { kind: "login" };
  if (!canUseApp(v, slug)) return { kind: "wrong", v };
  return { kind: "ok", v };
}
