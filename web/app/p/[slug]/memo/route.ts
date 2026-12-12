import { getProject } from "@/lib/data";
import { memoFilename, memoMarkdown } from "@/lib/memo";
import { validSlug } from "@/lib/research";

// Same refresh as the project page, so repeated exports never each cost a full database read.
export const revalidate = 2700;

const SITE_URL = process.env.SITE_URL || "http://localhost:3000";

// An empty list opts this route into on-demand caching (as the project page does); without it the
// handler ran, and read the database, on every request.
export async function generateStaticParams(): Promise<{ slug: string }[]> {
  return [];
}

/** The project's due-diligence export as Markdown (the page's facts, brief, flags and sources). */
export async function GET(_req: Request, ctx: { params: Promise<{ slug: string }> }): Promise<Response> {
  const slug = validSlug((await ctx.params).slug);
  try {
    const p = slug ? await getProject(slug) : null;
    if (!p) return new Response("Project not found.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
    const now = new Date();
    return new Response(memoMarkdown(p, SITE_URL, now), {
      headers: {
        "content-type": "text/markdown; charset=utf-8",
        "content-disposition": `attachment; filename="${memoFilename(p.slug, now)}"`,
        "x-robots-tag": "noindex",
      },
    });
  } catch (error) {
    console.error("memo: failed", error);
    return new Response("The export is unavailable right now. Try again shortly.", { status: 503, headers: { "retry-after": "60" } });
  }
}
