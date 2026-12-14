import type { Metadata } from "next";
import { BoreHead } from "@/components/BoreHead";
import { LayerEnd } from "@/components/LayerEnd";
import { HoldingsTable, HoldingsTotal } from "@/components/Holdings";
import { Source, Unknown } from "@/components/ui";
import { FEE_BPS, FUND_WALLET } from "@/lib/fees";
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

const amount = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 4 });

/** The fund's dollar value, large, with what it holds (SOL first) underneath. Unpriced tokens are left out of the
 * dollar total and counted, never taken as $0. */
function FundValue({ items }: { items: Holding[] }) {
  const priced = items.filter((h) => h.usd !== null);
  const total = priced.reduce((t, h) => t + (h.usd ?? 0), 0);
  const held = items.slice(0, 3).map((h) => `${amount.format(h.amount)} ${h.symbol ?? shortAddress(h.mint)}`);
  return (
    <p className="fund-value">
      <span className="tabular">{items.length && !priced.length ? <Unknown /> : usd(total)}</span>
      {held.length > 0 && (
        <span className="fund-value-held">
          {held.join(" · ")}
          {items.length > held.length && ` + ${count(items.length - held.length)} more`}
        </span>
      )}
      <span className="text-sm text-muted">
        {items.length === priced.length ? "in the fund now" : `in the fund now, from ${count(priced.length)} of ${count(items.length)} holdings with a price`}
      </span>
    </p>
  );
}

// The numbers here match collectors/fund.py (FUND_SHARE, BUY_EVERY_DAYS, PAYOUT_EVERY_DAYS, PAYOUT_SHARE, TOKEN_CAP,
// HOLD_DAYS). Change both together.
const FEE_SHARE = 40;
const BUY_DAYS = 3;
const PAY_DAYS = 7;
const TOKEN_CAP = 20;
const HOLD_DAYS = 7;

/** The rule as one picture: where a fee goes, step by step, with the fund's live value in the middle. */
function FundFlow({ value }: { value: React.ReactNode }) {
  return (
    <figure className="bore-figure fund-flow">
      <ol>
        <li>
          <span className="fund-flow-label">You buy through UpNComing</span>
          <span className="fund-flow-note">we take a {FEE_BPS / 100}% swap fee</span>
        </li>
        <li className="fund-flow-step">{FEE_SHARE}% of fees</li>
        <li className="fund-flow-fund">
          <span className="fund-flow-label">The fund</span>
          {value}
        </li>
        <li className="fund-flow-step">buys every {BUY_DAYS} days</li>
        <li>
          <span className="fund-flow-label">Tokens our buyers hold</span>
          <span className="fund-flow-note">most different wallets first, {TOKEN_CAP}% cap each</span>
        </li>
        <li className="fund-flow-step">half paid out every week</li>
        <li>
          <span className="fund-flow-label">Wallets that still hold</span>
          <span className="fund-flow-note">paid in those tokens</span>
        </li>
      </ol>
    </figure>
  );
}

export default async function FundPage() {
  const { balance, paid, readAt } = await fundNow();
  const priced = balance?.items.filter((h) => h.usd !== null) ?? [];
  const inFund = !balance ? <Unknown /> : balance.items.length && !priced.length ? <Unknown /> : usd(priced.reduce((t, h) => t + (h.usd ?? 0), 0));
  return (
    <div>
      <BoreHead
        title="The people's fund"
        readings={[
          ["In the fund", inFund],
          ["Paid out", !paid ? <Unknown key="p" /> : paid.payouts === 0 ? "nothing yet" : usd(paid.totalUsd)],
        ]}
        headline={{ value: `${FEE_SHARE}%`, label: `of every swap fee goes into the fund. It buys every ${BUY_DAYS} days and pays out weekly.` }}
        lede={
          <>
            Buy any covered token that already trades, through a Jupiter swap on its project page. We take a {FEE_BPS / 100}% fee. The fund buys the tokens our buyers hold and pays a share back, in those tokens, to
            the people who kept them.
          </>
        }
        figure={<FundFlow value={balance ? <FundValue items={balance.items} /> : <Unknown>Not readable just now</Unknown>} />}
      />

      <section className="stratum" aria-labelledby="now">
        <div className="stratum-head">
          <h2 id="now" className="section-title">
            The fund now
          </h2>
          <p className="stratum-reading">Read on-chain</p>
          <p className="stratum-note">Anyone can check the wallet.</p>
        </div>
        <div className="stratum-body space-y-4">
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
                Wallet <span className="font-mono">{shortAddress(FUND_WALLET)}</span>{" "}
                <Source url={`https://solscan.io/account/${FUND_WALLET}`} checkedAt={balance.checkedAt} />
              </p>
              <HoldingsTotal items={balance.items} />
              {balance.items.length > 0 && <HoldingsTable items={balance.items} owner={FUND_WALLET} checkedAt={balance.checkedAt} />}
            </>
          )}
          <div className="fund-paid">
            <h3 className="font-semibold">Paid out so far</h3>
            {!paid ? (
              <Unknown>We couldn&apos;t read the payout records just now.</Unknown>
            ) : paid.payouts === 0 ? (
              <p>
                Nothing yet: no payout round has been sent.{" "}
                <span className="text-xs text-muted">From our payout records, checked {date(readAt)}.</span>
              </p>
            ) : (
              <p>
                <span className="tabular text-lg font-semibold">{usd(paid.totalUsd)}</span>{" "}
                <span className="text-muted">
                  in {count(paid.payouts)} payouts to {count(paid.wallets)} wallets over {count(paid.rounds)} round
                  {paid.rounds === 1 ? "" : "s"}, last sent {date(paid.lastSentAt)}. Valued when sent; from our payout records,
                  each a transfer from the fund wallet
                </span>{" "}
                {FUND_WALLET && <Source url={`https://solscan.io/account/${FUND_WALLET}#transfers`} checkedAt={readAt} />}
              </p>
            )}
          </div>
        </div>
      </section>

      <section className="stratum" aria-labelledby="how">
        <div className="stratum-head">
          <h2 id="how" className="section-title">
            How it works
          </h2>
          <p className="stratum-reading">Three rules</p>
        </div>
        <ol className="stratum-body fund-steps">
          <li>
            <b className="fund-step-figure">{FEE_SHARE}%</b>
            <span>of every swap fee goes into the fund. Jupiter collects the fee inside the swap, and every 5 minutes the fund&apos;s share is paid into it automatically.</span>
          </li>
          <li>
            <b className="fund-step-figure">{BUY_DAYS} days</b>
            <span>
              Every {BUY_DAYS} days the fund buys the tokens held by the most different wallets that bought through us. No token
              gets more than {TOKEN_CAP}% of one round of buying.
            </span>
          </li>
          <li>
            <b className="fund-step-figure">{PAY_DAYS} days</b>
            <span>
              Every week, half of everything the fund holds is paid out, in those tokens, to wallets that bought through us and
              still hold what they bought.
            </span>
          </li>
        </ol>
      </section>

      <section className="stratum" aria-labelledby="share">
        <div className="stratum-head">
          <h2 id="share" className="section-title">
            Your share
          </h2>
          <p className="stratum-reading">Your score</p>
          <p className="stratum-note">Your payout is your score&apos;s share of everyone&apos;s.</p>
        </div>
        <div className="stratum-body space-y-3">
          <p>For each buy you made through us, your score adds:</p>
          <p className="fund-formula" aria-label={`the fee you paid, times the part you still hold, times how long you've held it, up to ${HOLD_DAYS} days`}>
            <span>the fee you paid</span>
            <i aria-hidden>×</i>
            <span>the part you still hold</span>
            <i aria-hidden>×</i>
            <span>how long you&apos;ve held it, up to {HOLD_DAYS} days</span>
          </p>
          <p className="text-sm text-muted">
            Held a full week, a buy counts in full at the next payout; bought mid-week, it counts for the days held (3½ days
            counts half). Sold half, it counts half. Selling everything drops that buy to zero.
          </p>
        </div>
      </section>

      <section className="stratum" aria-labelledby="small-print">
        <div className="stratum-head">
          <h2 id="small-print" className="section-title">
            Small print
          </h2>
        </div>
        <ul className="stratum-body list-disc space-y-1 pl-5">
          <li>Swaps run through Jupiter from your own wallet. We never hold your funds or keys.</li>
          <li>Payouts are in the fund&apos;s tokens, whose prices go down as well as up. Tokens with no market price aren&apos;t paid out.</li>
          <li>The fund&apos;s buys follow what buyers hold, not our judgment. Nothing here is a recommendation or advice.</li>
        </ul>
      </section>
      <LayerEnd>That&apos;s the whole fund: what it holds, what it paid, and the rules.</LayerEnd>
    </div>
  );
}
