import { getActiveViewer } from "@/lib/guard";
import { canDownload, readBytes } from "@/lib/messageFiles";
import { audit } from "@/lib/audit";
import { requestIp } from "@/lib/net";

export const dynamic = "force-dynamic";

/** Access-checked download. Images, audio and PDFs open inline (sandboxed); everything else downloads. Non-uploader views are audited. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = await getActiveViewer();
  if (!v) return new Response("Unauthorized", { status: 401 });
  const a = await canDownload(v, id);
  if (!a) return new Response("Not found", { status: 404 });
  if (a.uploaderUserId !== v.user.id) await audit(v.user.id, "message_attachment_view", "message_attachment", a.id, a.kind, requestIp(req));
  const inline = a.kind === "image" || a.kind === "audio" || a.kind === "pdf";
  const name = encodeURIComponent(a.name);
  return new Response(new Uint8Array(readBytes(a)), {
    headers: {
      "Content-Type": a.mime, "Content-Length": String(a.size), "Cache-Control": "private, max-age=300",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${name}`,
      "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'",
    },
  });
}
