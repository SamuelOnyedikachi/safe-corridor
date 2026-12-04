import { appManifest, isAppSlug } from "@/lib/apps";

export async function GET(_: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!isAppSlug(slug)) return new Response("Not found", { status: 404 });
  return new Response(JSON.stringify(appManifest(slug)), { headers: { "content-type": "application/manifest+json", "cache-control": "public, max-age=3600" } });
}
