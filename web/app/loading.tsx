/** While a page's data loads, Dig peeks out of the hole (brand guide: Peek for loading states). */
export default function Loading() {
  return (
    <div className="dig-loading" role="status">
      {/* eslint-disable-next-line @next/next/no-img-element -- static brand SVG */}
      <img src="/brand/dig-peek.svg" alt="" aria-hidden width={112} height={112} className="dig-peek" />
      <p className="text-sm text-muted">Digging up the evidence…</p>
    </div>
  );
}
