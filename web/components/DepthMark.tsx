/** A depth reading inside a long list, like the marks down a borehole log: how far down you are, of how many. */
export function DepthMark({ at, of }: { at: number; of: number }) {
  return (
    <li className="depth-mark" aria-hidden>
      <span className="depth-mark-rule" />
      <span className="depth-mark-reading font-mono">
        {at} of {of}
      </span>
      <span className="depth-mark-line" />
    </li>
  );
}

/** Every tenth row gets a mark above it. */
export const markAt = (i: number) => i > 0 && i % 10 === 0;
