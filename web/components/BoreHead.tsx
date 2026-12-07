import { BoreTunnel } from "@/components/BoreTunnel";

/** Every inner page opens like a borehole log: a wide title, the readings for what lies below, and a depth rule. */
export function BoreHead({
  title,
  tunnel,
  lede,
  readings,
  children,
  figure,
}: {
  title: React.ReactNode;
  lede?: React.ReactNode;
  readings?: [string, React.ReactNode][];
  children?: React.ReactNode;
  /** Show the tunnel porthole: the page's own project slugs, or true for every project with a tile. */
  tunnel?: string[] | true;
  /** The page's own figure (a BoreTunnel drawn from its data), in place of the plain porthole. */
  figure?: React.ReactNode;
}) {
  return (
    <header className="bore-head">
      <h1 className="page-title">{title}</h1>
      {readings && readings.length > 0 && (
        <dl className="bore-readings">
          {readings.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="depth-rule" aria-hidden />
      {(lede || children || tunnel || figure) && (
        <div className="bore-foot">
          {lede && <p className="bore-lede">{lede}</p>}
          {children && <div className="bore-actions">{children}</div>}
          {figure ?? (tunnel && <BoreTunnel slugs={tunnel === true ? undefined : tunnel} />)}
        </div>
      )}
    </header>
  );
}
