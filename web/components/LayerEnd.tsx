import Link from "next/link";

/** The bottom of an inner page's log: Dig peeks out (brand guide: Peek), with the way back to every raise. */
export function LayerEnd({ children }: { children: React.ReactNode }) {
  return (
    <div className="layer-end">
      {/* eslint-disable-next-line @next/next/no-img-element -- static brand SVG */}
      <img src="/brand/dig-peek.svg" alt="" aria-hidden width={80} height={80} />
      <p>
        {children} <Link href="/discover">See every raise</Link>
      </p>
    </div>
  );
}
