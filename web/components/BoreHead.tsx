import { BoreTunnel } from "@/components/BoreTunnel";

function Readings({ readings }: { readings: [string, React.ReactNode][] }) {
  return (
    <dl className="bore-readings">
      {readings.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Every inner page opens like a borehole log: a wide title, the readings for what lies below, and a depth rule. */
export function BoreHead({
  title,
  tunnel,
  lede,
  readings,
  children,
  figure,
  headline,
  wide,
  mouth,
}: {
  title: React.ReactNode;
  lede?: React.ReactNode;
  readings?: [string, React.ReactNode][];
  children?: React.ReactNode;
  /** Show the tunnel porthole: the page's own project slugs, or true for every project with a tile. */
  tunnel?: string[] | true;
  /** The page's own figure (a BoreTunnel drawn from its data), in place of the plain porthole. */
  figure?: React.ReactNode;
  /** The page's one big reading, poster size under the lede: a figure and what it counts (with its denominator). */
  headline?: { value: React.ReactNode; label: React.ReactNode };
  /** Figure first and full width, the lede and headline side by side under it: the other opening, so pages differ. */
  wide?: boolean;
  /** The tunnel is the poster: it fills the first screen beside the title, the big reading sits in its mouth. */
  mouth?: boolean;
}) {
  if (mouth && figure) {
    return (
      <header className="bore-head" data-mouth>
        <h1 className="page-title">{title}</h1>
        <div className="bore-mouth">
          {figure}
          {/* Drawn in the tunnel's dark far end; the same reading is in the text below for screen readers. */}
          {headline && (
            <span className="bore-mouth-value tabular" aria-hidden>
              {headline.value}
            </span>
          )}
        </div>
        <div className="bore-say">
          {headline && (
            <p className="bore-headline">
              <span className="sr-only">{headline.value} </span>
              <span className="bore-headline-label">{headline.label}</span>
            </p>
          )}
          {lede && <p className="bore-lede">{lede}</p>}
          {readings && readings.length > 0 && <Readings readings={readings} />}
          {children && <div className="bore-actions">{children}</div>}
        </div>
      </header>
    );
  }
  return (
    <header className="bore-head" data-wide={wide || undefined}>
      <h1 className="page-title">{title}</h1>
      {readings && readings.length > 0 && <Readings readings={readings} />}
      <div className="depth-rule" aria-hidden />
      {wide && figure && <div className="bore-wide">{figure}</div>}
      {(lede || children || tunnel || figure || headline) && (
        <div className="bore-foot">
          <div className="bore-say">
            {lede && <p className="bore-lede">{lede}</p>}
            {headline && (
              <p className="bore-headline">
                <span className="bore-headline-value tabular">{headline.value}</span>
                <span className="bore-headline-label">{headline.label}</span>
              </p>
            )}
            {children && <div className="bore-actions">{children}</div>}
          </div>
          {!wide && (figure ?? (tunnel && <BoreTunnel slugs={tunnel === true ? undefined : tunnel} />))}
        </div>
      )}
    </header>
  );
}
