import type { Metadata } from "next";
import Link from "next/link";
import { FundRewards, HoldingsTable, HoldingsTotal } from "@/components/Holdings";
import { CoverageBars, FlagCounts, Source, Unknown } from "@/components/ui";
import { WalletForm } from "@/components/WalletForm";
import { currentWallet } from "@/lib/auth";
import { projectsByMint } from "@/lib/data";
import { FUND_WALLET } from "@/lib/fees";
import { count, shortAddress, usd } from "@/lib/format";
import { holdings, walletRewards, type Holding, type Rewards } from "@/lib/holdings";
import { isSolanaAddress } from "@/lib/solana";

// Always live, never cached or prerendered: the address is never stored.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Wallet check",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function WalletResultPage(props: PageProps<"/wallet/[address]">) {
  const { address } = await props.params;
  const valid = isSolanaAddress(address);
  // Fund rewards are shown only to the wallet's signed-in owner.
  const mine = valid && (await currentWallet()) === address;
  const byMint = valid ? await projectsByMint() : new Map();
  let items: Holding[] = [];
  let checkedAt = "";
  let error: string | null = null;
  if (valid) {
    try {
      ({ items, checkedAt } = await holdings(address, new Set(byMint.keys())));
    } catch {
      error = "We couldn't read this wallet from the Solana RPC just now. Try again in a minute.";
    }
  }
  let rewards: Rewards | null = null;
  if (mine) rewards = await walletRewards(address).catch(() => null);
  const tracked = items.filter((h) => byMint.has(h.mint));
  const others = items.filter((h) => !byMint.has(h.mint));

  return (
    <div className="space-y-8 pt-4">
      <h1 className="page-title">{mine ? "My holdings" : "Check my bag"}</h1>
      <div className="depth-rule" aria-hidden />
      {!mine && <WalletForm initial={valid ? address : ""} />}
      {!valid ? (
        <p className="text-red" role="alert">
          That isn&apos;t a valid Solana address.
        </p>
      ) : error ? (
        <p className="text-red" role="alert">
          {error}
        </p>
      ) : (
        <>
          <p className="text-sm text-muted">
            Wallet <span className="font-mono">{shortAddress(address)}</span> holds {count(tracked.length)} tracked startup token
            {tracked.length === 1 ? "" : "s"}
            {others.length > 0 && ` and ${count(others.length)} other holding${others.length === 1 ? "" : "s"}`}.{" "}
            {mine ? "You're signed in with this wallet." : "Read-only; this address isn't stored."}
          </p>
          <HoldingsTotal items={items} />
          {tracked.length === 0 ? (
            <p className="text-sm">
              None of this wallet&apos;s tokens are startup tokens we track. <Link href="/discover">See what we track</Link>.
            </p>
          ) : (
            <ul className="grid gap-3 md:grid-cols-2">
              {tracked.map((h) => {
                const p = byMint.get(h.mint)!;
                return (
                  <li key={h.mint} className="panel">
                    <div className="flex items-baseline justify-between gap-2">
                      <Link href={`/p/${p.slug}`} className="text-lg font-semibold text-text hover:text-accent">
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
                    <Link href={`/p/${p.slug}`} className="mt-2 inline-block text-sm">
                      Full evidence →
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
          {others.length > 0 && (
            <section aria-labelledby="others" className="space-y-2">
              <h2 id="others" className="section-title">
                Everything else
              </h2>
              <HoldingsTable items={others} owner={address} checkedAt={checkedAt} />
            </section>
          )}
        </>
      )}
      {mine && (
        <section aria-labelledby="rewards" className="space-y-2">
          <h2 id="rewards" className="section-title">
            People&apos;s fund rewards
          </h2>
          {rewards ? <FundRewards r={rewards} fundWallet={FUND_WALLET} /> : <Unknown>We couldn&apos;t read the fund records just now.</Unknown>}
          <p className="text-sm">
            <Link href="/fund">How the people&apos;s fund works</Link>
          </p>
        </section>
      )}
    </div>
  );
}
