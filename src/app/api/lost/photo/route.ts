import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { sameOrigin } from "@/lib/net";
import { ATTACH_LIMITS, saveUpload } from "@/lib/messageFiles";

export const dynamic = "force-dynamic";

/** Optional photo for a left-item request (multipart "file", images only). Private to the uploader until sent. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ ok: false, error: "Bad origin" }, { status: 403 });
  const v = await getActiveViewer();
  if (!v) return NextResponse.json({ ok: false, error: "Sign in first." }, { status: 401 });
  if (Number(req.headers.get("content-length") ?? 0) > ATTACH_LIMITS.maxBytes + 64_000) return NextResponse.json({ ok: false, error: "The photo is larger than 10 MB." }, { status: 413 });
  const f = (await req.formData().catch(() => null))?.get("file");
  if (!f || typeof f === "string") return NextResponse.json({ ok: false, error: "No photo received." }, { status: 400 });
  if (!f.type.startsWith("image/")) return NextResponse.json({ ok: false, error: "Send a photo (JPG, PNG or WebP)." }, { status: 400 });
  const r = await saveUpload(v.user.id, { name: f.name, mime: f.type, bytes: Buffer.from(await f.arrayBuffer()) });
  if ("error" in r) return NextResponse.json({ ok: false, error: r.error }, { status: 400 });
  return NextResponse.json({ ok: true, id: r.meta.id });
}
