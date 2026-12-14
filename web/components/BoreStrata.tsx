import sites from "@/public/shots/sites.json";

const HAS_TILE = new Set(sites.map((s) => s.slug));

/** `alive` null is unknown: drawn dashed, never lit. */
export type Stratum = { label: string; note: string; screens: { slug: string; alive: boolean | null }[] };

/**
 * Survival's figure: a core sample. Each layer is a band of raise ages, newest at the surface and oldest at the
 * bottom, darker the deeper it lies. Screens still trading are lit, unknown ones dashed; each layer's label says
 * the count in words, so colour is never the only signal.
 */
export function BoreStrata({ strata, caption }: { strata: Stratum[]; caption?: React.ReactNode }) {
  const layers = strata.filter((s) => s.screens.length > 0);
  if (layers.length === 0) return null;
  return (
    <figure className="bore-figure bore-strata-figure">
      <div className="bore-strata" aria-hidden>
        {layers.map((s, i) => (
          <div key={s.label} className="bore-stratum" data-depth={Math.min(i, 4)}>
            <p className="bore-stratum-label">
              <b>{s.label}</b>
              <span>{s.note}</span>
            </p>
            <div className="bore-stratum-screens">
              {s.screens.map((t) => (
                <div
                  key={t.slug}
                  className="bore-wall-screen"
                  data-lit={t.alive === true || undefined}
                  data-unknown={t.alive === null || undefined}
                >
                  {HAS_TILE.has(t.slug) && (
                    // eslint-disable-next-line @next/next/no-img-element -- 200px static tiles made by scripts/tile-webp.mjs
                    <img src={`/tiles/xs/${t.slug}.webp`} alt="" width={200} height={125} decoding="async" />
                  )}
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
