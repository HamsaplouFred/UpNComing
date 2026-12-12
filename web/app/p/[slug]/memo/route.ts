import { getProject } from "@/lib/data";
import { memoFilename, memoMarkdown } from "@/lib/memo";
import { validSlug } from "@/lib/research";

export const dynamic = "force-dynamic";

/** The project's due-diligence export as Markdown (the page's facts, brief, flags and sources). */
export async function GET(request: Request, ctx: { params: Promise<{ slug: string }> }): Promise<Response> {
  const slug = validSlug((await ctx.params).slug);
  const p = slug ? await getProject(slug) : null;
  if (!p) return new Response("Project not found.", { status: 404 });
  const now = new Date();
  return new Response(memoMarkdown(p, process.env.SITE_URL || new URL(request.url).origin, now), {
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      "content-disposition": `attachment; filename="${memoFilename(p.slug, now)}"`,
      "cache-control": "no-store",
      "x-robots-tag": "noindex",
    },
  });
}
