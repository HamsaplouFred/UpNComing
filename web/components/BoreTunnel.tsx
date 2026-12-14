import sites from "@/public/shots/sites.json";

const HAS_TILE = new Set(sites.map((s) => s.slug));
const PER_RING = 6;
const RADIUS = 130; // px; .bore-tunnel's perspective is tuned to it
const GAP = 10;
const TILE_W = Math.round((2 * Math.PI * RADIUS) / PER_RING) - GAP;
const TILE_H = Math.round(TILE_W * 0.625);
const SPACING = TILE_H + GAP;

/** One screen in a page's figure. `lit` marks the screens the caption is about; a null slug is a bare panel. */
export type Tile = { slug: string | null; lit?: boolean; label?: string };

/**
 * Each inner page's own slice of the home tunnel, drawn from that page's data: up to three rings of screens with
 * the ones the caption names lit and the rest dimmed, or (shape "facing") the compared screens turned toward
 * each other. The caption says in words what the light means, so colour is never the only signal.
 */
export function BoreTunnel({
  slugs,
  tiles,
  caption,
  shape = "tunnel",
}: {
  slugs?: string[];
  tiles?: Tile[];
  caption?: React.ReactNode;
  shape?: "tunnel" | "facing" | "wall";
}) {
  const all: Tile[] = tiles ?? (slugs ?? sites.map((s) => s.slug)).map((slug) => ({ slug }));
  const seen = new Set<string>();
  const picked = all.filter((t) => {
    if (t.slug === null) return true;
    if (!HAS_TILE.has(t.slug) || seen.has(t.slug)) return false;
    seen.add(t.slug);
    return true;
  });
  const lighting = picked.some((t) => t.lit !== undefined);

  // The wall: every screen laid flat, full width, lit by the page's data, with a scan line reading down it like a core.
  if (shape === "wall") {
    const screens = picked.filter((t) => t.slug !== null);
    if (screens.length < PER_RING) return null;
    return (
      <figure className="bore-figure bore-wall-figure">
        <div className="bore-wall" data-lighting={lighting || undefined} aria-hidden>
          {screens.map((t) => (
            <div key={t.slug} className="bore-wall-screen" data-lit={t.lit || undefined}>
              {/* eslint-disable-next-line @next/next/no-img-element -- 200px static tiles made by scripts/tile-webp.mjs */}
              <img src={`/tiles/xs/${t.slug}.webp`} alt="" width={200} height={125} decoding="async" />
            </div>
          ))}
          <span className="bore-wall-scan" />
        </div>
        {caption && <figcaption className="bore-caption">{caption}</figcaption>}
      </figure>
    );
  }

  if (shape === "facing") {
    const three = picked.filter((t) => t.slug !== null).slice(0, 3);
    if (three.length < 2) return null;
    return (
      <figure className="bore-figure">
        <div className="bore-tunnel bore-facing" aria-hidden>
          {three.map((t, i) => (
            <div key={t.slug} className="bore-facing-screen" data-at={three.length === 2 ? ["left", "right"][i] : ["left", "mid", "right"][i]}>
              {/* eslint-disable-next-line @next/next/no-img-element -- the same small static tile the thumbnails use */}
              <img src={`/tiles/sm/${t.slug}.webp`} alt="" width={TILE_W} height={TILE_H} loading="lazy" decoding="async" />
            </div>
          ))}
        </div>
        {caption && <figcaption className="bore-caption">{caption}</figcaption>}
      </figure>
    );
  }

  const ringed = picked.slice(0, PER_RING * 3);
  if (ringed.length < PER_RING) return null;
  const rings = [0, 1, 2].map((r) => ringed.slice(r * PER_RING, (r + 1) * PER_RING)).filter((r) => r.length === PER_RING);
  rings.push(Array<Tile>(PER_RING).fill({ slug: null }));
  return (
    <figure className="bore-figure">
      <div className="bore-tunnel" data-lighting={lighting || undefined} aria-hidden>
        {rings.map((ring, r) => (
          <div key={r} className="bore-tunnel-ring" style={{ transform: `translateZ(${40 - r * SPACING}px)` }}>
            <div className={r % 2 ? "bore-tunnel-spin bore-tunnel-spin-rev" : "bore-tunnel-spin"}>
              {ring.map((t, i) => (
                <div
                  key={i}
                  className="bore-tunnel-slot"
                  data-lit={t.lit || undefined}
                  style={{
                    width: TILE_W,
                    height: TILE_H,
                    transform: `rotateZ(${(360 / PER_RING) * i + (r % 2) * (180 / PER_RING)}deg) translateY(${-RADIUS}px) rotateX(-90deg)`,
                  }}
                >
                  {t.slug ? (
                    // eslint-disable-next-line @next/next/no-img-element -- the same small static tile the thumbnails use
                    <img src={`/tiles/sm/${t.slug}.webp`} alt="" width={TILE_W} height={TILE_H} loading="lazy" decoding="async" fetchPriority="low" />
                  ) : t.label ? (
                    <span className="bore-tunnel-label">{t.label}</span>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      {caption && <figcaption className="bore-caption">{caption}</figcaption>}
    </figure>
  );
}
