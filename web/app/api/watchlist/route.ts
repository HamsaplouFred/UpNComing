import { NextResponse } from "next/server";
import { currentWallet } from "@/lib/auth";
import { feedUrl } from "@/lib/feed";
import { sameOrigin } from "@/lib/origin";
import { mergeWatched, setWatched, validSlug, WATCH_MAX, watchedSlugs } from "@/lib/research";

export const dynamic = "force-dynamic";
const NO_STORE = { "cache-control": "no-store" };
const fail = (status: number, error: string) => NextResponse.json({ error }, { status, headers: NO_STORE });

/** The signed-in wallet's watchlist and its private alerts feed link; nobody signed in: empty. */
export async function GET(request: Request): Promise<NextResponse> {
  const wallet = await currentWallet();
  if (!wallet) return NextResponse.json({ wallet: null, slugs: [], feedUrl: null }, { headers: NO_STORE });
  try {
    return NextResponse.json({ wallet, slugs: await watchedSlugs(wallet), feedUrl: await feedUrl(wallet, request) }, { headers: NO_STORE });
  } catch (error) {
    console.error("watchlist: read failed", error);
    return fail(503, "Your saved watchlist is unavailable right now.");
  }
}

/** Watch or unwatch one project. Body: { slug, on }. */
export async function POST(request: Request): Promise<NextResponse> {
  if (!sameOrigin(request)) return fail(403, "Not allowed.");
  const wallet = await currentWallet();
  if (!wallet) return fail(401, "Sign in to save your watchlist.");
  const body = (await request.json().catch(() => null)) as { slug?: unknown; on?: unknown } | null;
  const slug = validSlug(body?.slug);
  if (!slug || typeof body?.on !== "boolean") return fail(400, "Bad request.");
  try {
    if (body.on && (await watchedSlugs(wallet)).length >= WATCH_MAX) return fail(400, `You can watch up to ${WATCH_MAX} projects.`);
    await setWatched(wallet, slug, body.on);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    console.error("watchlist: write failed", error);
    return fail(503, "Couldn't save that. Try again.");
  }
}

/** Add this browser's watchlist to the account. Body: { slugs }. Returns the merged list. */
export async function PUT(request: Request): Promise<NextResponse> {
  if (!sameOrigin(request)) return fail(403, "Not allowed.");
  const wallet = await currentWallet();
  if (!wallet) return fail(401, "Sign in to save your watchlist.");
  const body = (await request.json().catch(() => null)) as { slugs?: unknown } | null;
  if (!Array.isArray(body?.slugs) || body.slugs.length > WATCH_MAX) return fail(400, "Bad request.");
  const slugs = body.slugs.map(validSlug).filter((s): s is string => s !== null);
  try {
    return NextResponse.json({ slugs: await mergeWatched(wallet, slugs) }, { headers: NO_STORE });
  } catch (error) {
    console.error("watchlist: merge failed", error);
    return fail(503, "Couldn't save that. Try again.");
  }
}
