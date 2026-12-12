import { atom, feedEntries, walletForFeedKey } from "@/lib/feed";
import { watchedSlugs } from "@/lib/research";

export const dynamic = "force-dynamic";

/** The private alerts feed for one wallet's watchlist (?key= from /api/watchlist). */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const wallet = await walletForFeedKey(url.searchParams.get("key"));
  if (!wallet) return new Response("This feed link is not valid. Copy a new one from your watchlist.", { status: 404 });
  const site = process.env.SITE_URL || url.origin;
  try {
    const entries = await feedEntries(await watchedSlugs(wallet), site);
    return new Response(atom(entries, url.toString(), site), {
      headers: { "content-type": "application/atom+xml; charset=utf-8", "cache-control": "private, max-age=900", "x-robots-tag": "noindex" },
    });
  } catch (error) {
    console.error("feed: failed", error);
    return new Response("The feed is unavailable right now.", { status: 503, headers: { "retry-after": "300" } });
  }
}
