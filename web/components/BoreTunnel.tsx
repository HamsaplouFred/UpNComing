import sites from "@/public/shots/sites.json";

const HAS_TILE = new Set(sites.map((s) => s.slug));
const PER_RING = 6;
const RADIUS = 130; // px; .bore-tunnel's perspective is tuned to it
const GAP = 10;
const TILE_W = Math.round((2 * Math.PI * RADIUS) / PER_RING) - GAP;
const TILE_H = Math.round(TILE_W * 0.625);
const SPACING = TILE_H + GAP;

/**
 * A porthole down the home page's tunnel, built from this page's own projects: up to three rings of their
 * sites, a ring of bare panels; the lime core is the background glow. Decorative; the page says it all in text.
 */
export function BoreTunnel({ slugs }: { slugs?: string[] }) {
  const picked = (slugs ?? sites.map((s) => s.slug)).filter((s, i, all) => HAS_TILE.has(s) && all.indexOf(s) === i).slice(0, PER_RING * 3);
  if (picked.length < PER_RING) return null;
  const rings = [0, 1, 2].map((r) => picked.slice(r * PER_RING, (r + 1) * PER_RING)).filter((r) => r.length === PER_RING) as (string | null)[][];
  rings.push(Array<string | null>(PER_RING).fill(null));
  return (
    <div className="bore-tunnel" aria-hidden>
      {rings.map((ring, r) => (
        <div key={r} className="bore-tunnel-ring" style={{ transform: `translateZ(${40 - r * SPACING}px)` }}>
          <div className={r % 2 ? "bore-tunnel-spin bore-tunnel-spin-rev" : "bore-tunnel-spin"}>
            {Array.from({ length: PER_RING }, (_, i) => {
              const slug = ring[i];
              return (
                <div
                  key={i}
                  className="bore-tunnel-slot"
                  style={{
                    width: TILE_W,
                    height: TILE_H,
                    transform: `rotateZ(${(360 / PER_RING) * i + (r % 2) * (180 / PER_RING)}deg) translateY(${-RADIUS}px) rotateX(-90deg)`,
                  }}
                >
                  {slug ? (
                    // eslint-disable-next-line @next/next/no-img-element -- the same small static tile the thumbnails use
                    <img src={`/tiles/sm/${slug}.webp`} alt="" width={TILE_W} height={TILE_H} loading="lazy" decoding="async" fetchPriority="low" />
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
