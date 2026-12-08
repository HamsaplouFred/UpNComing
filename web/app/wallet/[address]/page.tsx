import type { Metadata } from "next";
import Link from "next/link";
import { cache, Suspense } from "react";
import { BagProfit } from "@/components/BagProfit";
import { BoreHead } from "@/components/BoreHead";
import { FundRewards, HoldingsTable } from "@/components/Holdings";
import { CoverageBars, FlagCounts, Source, Unknown } from "@/components/ui";
import { WalletForm } from "@/components/WalletForm";
import { currentWallet } from "@/lib/auth";
import { projectsByMint } from "@/lib/data";
import { FUND_WALLET } from "@/lib/fees";
import { count, shortAddress, usd } from "@/lib/format";
import { holdings, walletRewards, type Holding } from "@/lib/holdings";
import { bagSeries, priceHistory } from "@/lib/profit";
import { isSolanaAddress } from "@/lib/solana";

// Always live, never cached or prerendered: the address is never stored.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Wallet check",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

// One read per request, shared by the stat card and the sections below it (React cache dedupes it).
const loadWallet = cache(async (address: string) => {
  const byMint = await projectsByMint();
  let items: Holding[] = [];
  let checkedAt = "";
  let error = false;
  try {
    ({ items, checkedAt } = await holdings(address, new Set(byMint.keys())));
  } catch {
    error = true;
  }
  const tracked = items.filter((h) => byMint.has(h.mint));
  const others = items.filter((h) => !byMint.has(h.mint));
  const amounts = new Map(tracked.map((h) => [h.mint, h.amount]));
  const series = tracked.length > 0 ? await priceHistory([...amounts.keys()]).then((rows) => bagSeries(rows, amounts)).catch(() => null) : null;
  return { byMint, items, checkedAt, error, tracked, others, series };
});

async function Worth({ address }: { address: string }) {
  const { items, error } = await loadWallet(address);
  const priced = items.filter((h) => h.usd !== null);
  if (error || (items.length > 0 && priced.length === 0)) return <Unknown />;
  return usd(priced.reduce((t, h) => t + (h.usd ?? 0), 0));
}

async function Tracked({ address }: { address: string }) {
  const { items, tracked, error } = await loadWallet(address);
  return error ? <Unknown /> : `${count(tracked.length)} of ${count(items.length)}`;
}

async function Moved({ address }: { address: string }) {
  const { series } = await loadWallet(address);
  const first = series?.points[0];
  const last = series?.points.at(-1);
  if (!first || !last || series.points.length < 2 || first.usd <= 0) return "not enough days yet";
  const pct = ((last.usd - first.usd) / first.usd) * 100;
  return <span className={pct >= 0 ? "text-accent" : "text-red"}>{`${pct >= 0 ? "▲ +" : "▼ −"}${Math.abs(pct).toFixed(1)}%`}</span>;
}

const stream = (key: string, node: React.ReactNode) => (
  <Suspense key={key} fallback="…">
    {node}
  </Suspense>
);

export default async function WalletResultPage(props: PageProps<"/wallet/[address]">) {
  const { address } = await props.params;
  const valid = isSolanaAddress(address);
  // Fund rewards are shown only to the wallet's signed-in owner.
  const mine = valid && (await currentWallet()) === address;
  // The heading and form paint at once; balances, prices and history stream in behind them.
  return (
    <div>
      <BoreHead
        title={mine ? "My holdings" : "Check my bag"}
        lede={
          mine
            ? `Your wallet ${shortAddress(address)}, read live from the Solana chain each time you open this page.`
            : "Paste any Solana address. We read it live from the chain: nothing to connect or sign, and the address isn't stored."
        }
        readings={
          valid
            ? [
                ["Worth", stream("w", <Worth address={address} />)],
                ["Tracked tokens", stream("t", <Tracked address={address} />)],
                ["Moved", stream("m", <Moved address={address} />)],
              ]
            : undefined
        }
      />
      {!mine && (
        <div className="wallet-form-row">
          <WalletForm initial={valid ? address : ""} />
        </div>
      )}
      {!valid ? (
        <p className="text-red" role="alert">
          That isn&apos;t a valid Solana address.
        </p>
      ) : (
        <Suspense fallback={<p className="min-h-[100svh] text-sm text-muted" role="status">Reading this wallet from the Solana RPC…</p>}>
          <WalletBody address={address} mine={mine} />
        </Suspense>
      )}
    </div>
  );
}

async function WalletBody({ address, mine }: { address: string; mine: boolean }) {
  const { byMint, checkedAt, error, tracked, others, series } = await loadWallet(address);
  if (error)
    return (
      <p className="text-red" role="alert">
        We couldn&apos;t read this wallet from the Solana RPC just now. Try again in a minute.
      </p>
    );
  const rewards = mine ? await walletRewards(address).catch(() => null) : null;
  return (
    <>
      {tracked.length > 0 && (
        <section className="stratum" aria-labelledby="moved">
          <div className="stratum-head">
            <h2 id="moved" className="section-title">
              How {mine ? "your" : "this"} bag has moved
            </h2>
            <p className="stratum-reading">Daily prices</p>
            <p className="stratum-note">Tracked startup tokens, at today&apos;s amounts.</p>
          </div>
          <div className="stratum-body">
            {series ? <BagProfit series={series} /> : <Unknown>We couldn&apos;t read our price history just now.</Unknown>}
          </div>
        </section>
      )}

      <section className="stratum" aria-labelledby="tracked">
        <div className="stratum-head">
          <h2 id="tracked" className="section-title">
            Tracked tokens
          </h2>
          <p className="stratum-reading">{count(tracked.length)} held</p>
          <p className="stratum-note">Each with the evidence we hold on it.</p>
        </div>
        <div className="stratum-body">
          {tracked.length === 0 ? (
            <p>
              None of this wallet&apos;s tokens are startup tokens we track. <Link href="/discover">See what we track</Link>.
            </p>
          ) : (
            <ul className="grid gap-3 md:grid-cols-2">
              {tracked.map((h) => {
                const p = byMint.get(h.mint)!;
                return (
                  <li key={h.mint} className="wallet-token">
                    <div className="flex items-baseline justify-between gap-2">
                      <Link href={`/p/${p.slug}`} className="project-link text-lg font-semibold">
                        {p.name}
                      </Link>
                      <span className="tabular text-sm text-muted">
                        {count(Math.round(h.amount * 100) / 100)} {p.ticker ? `$${p.ticker}` : ""}
                      </span>
                    </div>
                    <p className="mb-3 flex justify-between gap-2 text-xs text-muted">
                      <span>{p.launchpad}</span>
                      <span className="tabular">
                        Worth {h.usd !== null ? usd(h.usd) : <Unknown>no price</Unknown>}{" "}
                        <Source url={`https://dexscreener.com/solana/${h.mint}`} checkedAt={checkedAt} />
                      </span>
                    </p>
                    <CoverageBars coverage={p.coverage} />
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                      <FlagCounts red={p.red} green={p.green} unknown={p.unknown} />
                      <span className="tabular text-muted">
                        Liquidity {p.noPool ? "no pool" : p.liquidity.value !== null ? usd(p.liquidity.value, { compact: true }) : <Unknown />}
                      </span>
                    </div>
                    <Link href={`/p/${p.slug}`} className="go mt-2 py-1 text-sm">
                      Full evidence →
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {others.length > 0 && (
        <section className="stratum" aria-labelledby="others">
          <div className="stratum-head">
            <h2 id="others" className="section-title">
              Everything else
            </h2>
            <p className="stratum-reading">{count(others.length)} {others.length === 1 ? "holding" : "holdings"}</p>
          </div>
          <div className="stratum-body">
            <HoldingsTable items={others} owner={address} checkedAt={checkedAt} />
          </div>
        </section>
      )}

      {mine && (
        <section className="stratum" aria-labelledby="rewards">
          <div className="stratum-head">
            <h2 id="rewards" className="section-title">
              People&apos;s fund rewards
            </h2>
            <p className="stratum-reading">Yours only</p>
          </div>
          <div className="stratum-body space-y-3">
            {rewards ? <FundRewards r={rewards} fundWallet={FUND_WALLET} /> : <Unknown>We couldn&apos;t read the fund records just now.</Unknown>}
            <p className="text-sm">
              <Link href="/fund">How the people&apos;s fund works</Link>
            </p>
          </div>
        </section>
      )}
    </>
  );
}
