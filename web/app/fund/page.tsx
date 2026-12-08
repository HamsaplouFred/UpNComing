import type { Metadata } from "next";
import { HoldingsTable, HoldingsTotal } from "@/components/Holdings";
import { Source, Unknown } from "@/components/ui";
import { FUND_WALLET } from "@/lib/fees";
import { count, date, shortAddress, usd } from "@/lib/format";
import { fundTotals, holdings, type Holding } from "@/lib/holdings";

export const metadata: Metadata = {
  alternates: { canonical: "/fund" },
  title: "The people's fund",
  description: "Part of UpNComing's swap fees goes into a fund that pays buyers who hold, in the tokens the fund holds.",
};

export const revalidate = 2700; // 45 min: data jobs run hourly, and faster refresh drained Neon network transfer

async function fundNow() {
  const [balance, paid] = await Promise.all([
    FUND_WALLET ? holdings(FUND_WALLET).catch(() => null) : null,
    fundTotals().catch(() => null),
  ]);
  return { balance, paid, readAt: new Date().toISOString() };
}

/** The fund's dollar value, large. Unpriced tokens are left out and counted, never taken as $0. */
function FundValue({ items }: { items: Holding[] }) {
  const priced = items.filter((h) => h.usd !== null);
  const total = priced.reduce((t, h) => t + (h.usd ?? 0), 0);
  return (
    <p className="fund-value">
      <span className="tabular">{items.length && !priced.length ? <Unknown /> : usd(total)}</span>
      <span className="text-sm text-muted">
        {items.length === priced.length ? "in the fund now" : `in the fund now, from ${count(priced.length)} of ${count(items.length)} holdings with a price`}
      </span>
    </p>
  );
}

// The numbers here match collectors/fund.py. Change both together.
export default async function FundPage() {
  const { balance, paid, readAt } = await fundNow();
  return (
    <div className="read-page">
      <h1 className="page-title">The people&apos;s fund</h1>
      <p>
        You can buy any token we cover that already trades, through a Jupiter swap on its project page. We take a small fee. Part
        of that fee goes into a fund that buys the tokens our buyers hold, and pays a share back to them every month.
      </p>

      <section aria-labelledby="now" className="space-y-3">
        <h2 id="now" className="section-title">
          The fund now
        </h2>
        {balance && <FundValue items={balance.items} />}
        <h3 className="font-semibold">In the fund wallet</h3>
        {!FUND_WALLET ? (
          <Unknown>The fund wallet isn&apos;t set up on this site yet.</Unknown>
        ) : !balance ? (
          <p>
            <Unknown>We couldn&apos;t read the fund wallet just now.</Unknown>{" "}
            <a href={`https://solscan.io/account/${FUND_WALLET}`} target="_blank" rel="noopener noreferrer nofollow">
              See it on Solscan
            </a>
          </p>
        ) : (
          <>
            <p className="text-sm text-muted">
              Wallet <span className="font-mono">{shortAddress(FUND_WALLET)}</span>, read on-chain{" "}
              <Source url={`https://solscan.io/account/${FUND_WALLET}`} checkedAt={balance.checkedAt} />. Anyone can check it.
            </p>
            <HoldingsTotal items={balance.items} />
            {balance.items.length > 0 && <HoldingsTable items={balance.items} owner={FUND_WALLET} checkedAt={balance.checkedAt} />}
          </>
        )}
        <h3 className="pt-2 font-semibold">Paid out so far</h3>
        {!paid ? (
          <Unknown>We couldn&apos;t read the payout records just now.</Unknown>
        ) : paid.payouts === 0 ? (
          <p>
            Nothing yet: no payout round has been sent. <span className="text-xs text-muted">From our payout records, checked {date(readAt)}.</span>
          </p>
        ) : (
          <p>
            <span className="tabular text-lg font-semibold">{usd(paid.totalUsd)}</span>{" "}
            <span className="text-muted">
              in {count(paid.payouts)} payouts to {count(paid.wallets)} wallets over {count(paid.rounds)} round{paid.rounds === 1 ? "" : "s"}, last
              sent {date(paid.lastSentAt)}. Valued when sent; from our payout records, each a transfer from the fund wallet
            </span>{" "}
            {FUND_WALLET && <Source url={`https://solscan.io/account/${FUND_WALLET}#transfers`} checkedAt={readAt} />}
          </p>
        )}
      </section>

      <section aria-labelledby="how" className="space-y-2">
        <h2 id="how" className="section-title">
          How it works
        </h2>
        <ol className="list-decimal space-y-1 pl-5">
          <li><strong>30%</strong> of the swap fees we earn go into the fund.</li>
          <li>
            Each month the fund buys the tokens held by the <strong>most different wallets</strong> that bought through us. No
            single token gets more than <strong>20%</strong> of a month&apos;s buying.
          </li>
          <li>
            Each month <strong>half</strong> of everything the fund holds is paid out, in those tokens, to wallets that bought
            through us and <strong>still hold</strong> what they bought.
          </li>
        </ol>
      </section>

      <section aria-labelledby="share" className="space-y-2">
        <h2 id="share" className="section-title">
          Your share
        </h2>
        <p>Your share of a payout follows your score, and your score adds up, for each buy:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>the fee you paid on it,</li>
          <li>times the part of it you still hold (sold half, it counts half),</li>
          <li>times how long you&apos;ve held it: full after 30 days, half after 15.</li>
        </ul>
        <p>
          <strong>The limit:</strong> over all time, no wallet is paid more than <strong>half the fees it has paid</strong>. That
          makes trading just to collect payouts a losing game, however many wallets you use, and keeps the fund for people who
          actually hold. Anything above the limit stays in the fund.
        </p>
      </section>

      <section aria-labelledby="small-print" className="space-y-2">
        <h2 id="small-print" className="section-title">
          Small print
        </h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>Swaps run through Jupiter from your own wallet. We never hold your funds or keys.</li>
          <li>Payouts are in the fund&apos;s tokens, whose prices go down as well as up. Tokens with no market price aren&apos;t paid out.</li>
          <li>The fund&apos;s buys follow what buyers hold, not our judgment. Nothing here is a recommendation or advice.</li>
        </ul>
      </section>
    </div>
  );
}
