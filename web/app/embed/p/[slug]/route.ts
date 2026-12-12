import { getProject } from "@/lib/data";
import { embedHtml } from "@/lib/embed";
import { governanceOf } from "@/lib/governance";

// Same refresh as the project page. Open to every site on purpose: it is the public evidence, unchanged.
// shortcut: no embed_sites allowlist (SPEC Phase 8); add a frame-ancestors check if a launchpad needs a private one.
export const revalidate = 2700;

const SITE_URL = process.env.SITE_URL || "http://localhost:3000";

// An empty list opts this route into on-demand caching (as the project page does); without it the
// handler ran, and read the database, on every request.
export async function generateStaticParams(): Promise<{ slug: string }[]> {
  return [];
}

export async function GET(req: Request, ctx: { params: Promise<{ slug: string }> }): Promise<Response> {
  const { slug } = await ctx.params;
  const dark = new URL(req.url).searchParams.get("theme") === "dark";
  try {
    const p = await getProject(slug);
    if (!p) return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    const checkedAt = p.evidence.map((e) => e.lastCheckedAt ?? "").sort().at(-1) || null;
    const html = embedHtml(
      { slug: p.slug, name: p.name, ticker: p.ticker, launchpad: p.launchpad.name, coverage: p.coverage, flags: p.flags, checkedAt, governance: governanceOf(p.latest) },
      SITE_URL,
      dark,
    );
    return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=900" } });
  } catch (error) {
    console.error("embed failed", slug, error);
    return new Response("Evidence is unavailable right now.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}
