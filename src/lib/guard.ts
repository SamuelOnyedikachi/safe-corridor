import { redirect } from "next/navigation";
import { getViewer, type Viewer } from "./auth";

export async function requireViewer(check?: (v: Viewer) => boolean, next = "/"): Promise<Viewer> {
  const v = await getViewer();
  if (!v) redirect(`/login?next=${encodeURIComponent(next)}`);
  if (check && !check(v)) redirect("/forbidden");
  return v;
}
