import sites from "@/public/shots/sites.json";

const HAS_TILE = new Set(sites.map((s) => s.slug));

/** A small window onto the project's own site, the same tile the tunnel shows. Decorative: the row names the project. */
export function ProjectThumb({ slug, name }: { slug: string; name: string }) {
  if (!HAS_TILE.has(slug)) {
    return (
      <span className="thumb thumb-none" aria-hidden>
        {name.slice(0, 1)}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- static webp tile, already sized for this slot
    <img className="thumb" src={`/tiles/sm/${slug}.webp`} alt="" aria-hidden width={96} height={60} loading="lazy" decoding="async" />
  );
}
