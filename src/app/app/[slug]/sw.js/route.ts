import { appServiceWorker, isAppSlug } from "@/lib/apps";

export async function GET(_: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!isAppSlug(slug)) return new Response("Not found", { status: 404 });
  return new Response(appServiceWorker(slug), { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache", "service-worker-allowed": `/app/${slug}` } });
}
