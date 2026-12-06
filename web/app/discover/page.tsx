import type { Metadata } from "next";
import { DiscoverWall, type WallProject } from "@/components/DiscoverWall";
import { listProjects, listRaises, rank } from "@/lib/data";
import sites from "@/public/shots/sites.json";
import shots from "@/public/tiles/manifest.json";

export const metadata: Metadata = {
  title: "Discover",
  description: "Every Solana startup raise we track, as its own site, with the checked facts beside it.",
  alternates: { canonical: "/discover" },
};
export const revalidate = 2700; // 45 min: data jobs run hourly, and faster refresh drained Neon network transfer

const HAS_TILE = new Set<string>(shots);
const SITE = new Map(sites.map((s) => [s.slug, s]));

/** High-res capture when we have one (1440 wide, 2x file too); otherwise the older 960x600 tile. */
function shotFor(slug: string): WallProject["shot"] {
  const s = SITE.get(slug);
  if (s) return { src: `/shots/${slug}.jpg`, src2x: `/shots/${slug}@2x.jpg`, width: 1440, height: s.height };
  if (HAS_TILE.has(slug)) return { src: `/tiles/${slug}.jpg`, src2x: null, width: 960, height: 600 };
  return null;
}

export default async function DiscoverPage() {
  const now = new Date();
  const [projects, raises] = await Promise.all([listProjects(), listRaises()]);
  // Largest known raise per project; null stays null (unknown is never 0).
  const raised = new Map<string, number>();
  for (const r of raises) if (r.raisedUsd !== null) raised.set(r.slug, Math.max(raised.get(r.slug) ?? 0, r.raisedUsd));
  const ranked = rank(projects);
  const wall: WallProject[] = ranked.map((p) => {
    const site = SITE.get(p.slug);
    return {
      slug: p.slug,
      name: p.name,
      ticker: p.ticker,
      launchpad: p.launchpad,
      category: p.category,
      raiseDate: p.raiseDate,
      raisedUsd: raised.get(p.slug) ?? null,
      liquidity: p.noPool ? "none" : p.liquidity.value,
      red: p.red,
      green: p.green,
      unknown: p.unknown,
      shot: shotFor(p.slug),
      claim: site ? { text: site.description || null, url: site.url, capturedAt: site.capturedAt } : null,
    };
  });
  return <DiscoverWall projects={wall} rows={ranked} nowIso={now.toISOString()} />;
}
