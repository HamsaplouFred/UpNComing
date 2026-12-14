import { FontsReady } from "./FontsReady";

export type RosterName = {
  key: string;
  name: string;
  raises: number;
  pseudonym: boolean;
};

/**
 * People's figure: every name we track set as one block of type, like the credits of the dig. Founders on more
 * than one raise are lit and marked ×N; pseudonyms are set in mono with a dashed underline. The list below the
 * head carries the same names as links, so this copy is hidden from screen readers.
 */
export function BoreRoster({
  names,
  caption,
}: {
  names: RosterName[];
  caption?: React.ReactNode;
}) {
  if (names.length === 0) return null;
  return (
    <figure className="bore-figure bore-roster-figure">
      <FontsReady>
        <ul className="bore-roster" aria-hidden>
          {names.map((n) => (
            <li
              key={n.key}
              data-lit={n.raises > 1 || undefined}
              data-pseudo={n.pseudonym || undefined}
            >
              <span>
                {n.name}
                {n.raises > 1 && <sup>×{n.raises}</sup>}
              </span>
            </li>
          ))}
        </ul>
      </FontsReady>
      {caption && <figcaption className="bore-caption">{caption}</figcaption>}
    </figure>
  );
}
