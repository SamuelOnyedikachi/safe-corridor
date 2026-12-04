import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { sameOrigin } from "@/lib/net";
import { canUseMessages } from "@/lib/messages";
import { ATTACH_LIMITS, saveUpload } from "@/lib/messageFiles";

export const dynamic = "force-dynamic";

/** Upload one attachment (multipart "file"). It stays private to the uploader until it is sent in a message. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ ok: false, error: "Bad origin" }, { status: 403 });
  const v = await getActiveViewer();
  if (!v || !canUseMessages(v)) return NextResponse.json({ ok: false, error: "Not allowed." }, { status: 401 });
  if (Number(req.headers.get("content-length") ?? 0) > ATTACH_LIMITS.maxBytes + 64_000) return NextResponse.json({ ok: false, error: "The file is larger than 10 MB." }, { status: 413 });
  const fd = await req.formData().catch(() => null);
  const f = fd?.get("file");
  if (!f || typeof f === "string") return NextResponse.json({ ok: false, error: "No file received." }, { status: 400 });
  const r = await saveUpload(v.user.id, { name: f.name, mime: f.type, bytes: Buffer.from(await f.arrayBuffer()) });
  if ("error" in r) return NextResponse.json({ ok: false, error: r.error }, { status: 400 });
  return NextResponse.json({ ok: true, attachment: r.meta });
}
