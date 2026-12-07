import sites from "@/public/shots/sites.json";

const HAS_TILE = new Set(sites.map((s) => s.slug));

/** A small window onto the project's own site, the same tile the tunnel shows. Decorative: the row names the project. */
export function ProjectThumb({ slug, name, ticker }: { slug: string; name: string; ticker?: string | null }) {
  const face = HAS_TILE.has(slug) ? (
    // eslint-disable-next-line @next/next/no-img-element -- static webp tile, already sized for this slot
    <img className="thumb" src={`/tiles/sm/${slug}.webp`} alt="" aria-hidden width={96} height={60} loading="lazy" decoding="async" />
  ) : (
    <span className="thumb thumb-none" aria-hidden>
      {name.slice(0, 1)}
    </span>
  );
  if (!ticker) return face;
  // The tunnel's ticker sticker, stuck on the corner of the screen.
  return (
    <span className="thumb-pinned" aria-hidden>
      {face}
      <span className="thumb-pill">${ticker}</span>
    </span>
  );
}
