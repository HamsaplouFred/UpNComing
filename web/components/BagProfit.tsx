import { ProfitChart } from "@/components/LazyCharts";
import { count, date } from "@/lib/format";
import type { BagSeries } from "@/lib/profit";

// Small bags move by cents, so show them; whole dollars from $1,000 up.
const usd = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: Math.abs(n) < 1000 ? 2 : 0 }).format(n);

/** How a wallet's tracked tokens have moved: the change since our first recorded day, then the daily chart. */
export function BagProfit({ series }: { series: BagSeries }) {
  const { points, priced, total } = series;
  const first = points[0];
  const last = points.at(-1);
  const basis = (
    <p className="text-xs text-muted">
      Tracked startup tokens only ({count(priced)} of {count(total)} have a recorded price): what they would have been
      worth each day, at the amounts this wallet holds today and our daily DexScreener price. It isn&apos;t your cost:
      we don&apos;t know when or at what price you bought.
    </p>
  );
  if (!first || !last || points.length < 2)
    return (
      <div className="space-y-2">
        <p className="text-sm">We need prices from at least two days for these tokens before we can chart them.</p>
        {basis}
      </div>
    );
  const diff = last.usd - first.usd;
  const pct = first.usd > 0 ? (diff / first.usd) * 100 : null;
  const up = diff >= 0;
  return (
    <div className="space-y-3">
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className={`tabular text-3xl font-semibold ${up ? "text-accent" : "text-red"}`}>
          <span aria-hidden="true">{up ? "▲ " : "▼ "}</span>
          {up ? "+" : "−"}
          {usd(Math.abs(diff))}
          {pct !== null && ` (${up ? "+" : "−"}${Math.abs(pct).toFixed(1)}%)`}
        </span>
        <span className="text-sm text-muted">
          {up ? "up" : "down"} since {date(first.date)}, from {usd(first.usd)} to {usd(last.usd)}
        </span>
      </p>
      <ProfitChart data={points} />
      {basis}
    </div>
  );
}
