import { Source, Unknown } from "@/components/ui";
import { count, date, shortAddress, usd } from "@/lib/format";
import { NATIVE, type Holding, type Rewards } from "@/lib/holdings";

const amount = (n: number) =>
  count(n >= 1 ? Math.round(n * 100) / 100 : Number(n.toPrecision(3)));

/** Total of the priced holdings, with its denominator ("3 of 5 priced"). */
export function HoldingsTotal({ items }: { items: Holding[] }) {
  const priced = items.filter((h) => h.usd !== null);
  const total = priced.reduce((t, h) => t + (h.usd ?? 0), 0);
  if (items.length === 0)
    return <p className="text-sm">Empty: it holds no SOL and no tokens.</p>;
  return (
    <p className="text-sm">
      <span className="tabular text-lg font-semibold">
        {priced.length ? usd(total) : <Unknown />}
      </span>{" "}
      <span className="text-muted">
        across {count(priced.length)} of {count(items.length)} holdings with a
        market price
      </span>
    </p>
  );
}

/** One row per token: name or address, amount, value (Unknown when there is no price). */
export function HoldingsTable({
  items,
  owner,
  checkedAt,
}: {
  items: Holding[];
  owner: string;
  checkedAt: string;
}) {
  // Wallets collect airdropped junk: past 20 unpriced tokens, count them instead of listing them.
  const unpriced = items.filter((h) => h.usd === null);
  const rows =
    unpriced.length > 20 ? items.filter((h) => h.usd !== null) : items;
  return (
    <>
      <table className="w-full text-sm">
        <caption className="pb-2 text-left text-xs text-muted">
          Balances from the Solana RPC{" "}
          <Source
            url={`https://solscan.io/account/${owner}`}
            checkedAt={checkedAt}
          />
          , prices from DexScreener{" "}
          <Source url="https://dexscreener.com/solana" checkedAt={checkedAt} />
        </caption>
        <thead>
          <tr className="text-left text-muted">
            <th className="py-1 font-normal">Token</th>
            <th className="py-1 text-right font-normal">Amount</th>
            <th className="py-1 text-right font-normal">Value</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((h) => (
            <tr key={h.mint}>
              <td className="py-1.5">
                {h.symbol || (
                  <span className="font-mono">{shortAddress(h.mint)}</span>
                )}
                {h.symbol && h.mint !== NATIVE && (
                  <span
                    className="ml-2 font-mono text-xs text-muted"
                    title={h.mint}
                  >
                    {shortAddress(h.mint)}
                  </span>
                )}
              </td>
              <td className="tabular py-1.5 text-right">{amount(h.amount)}</td>
              <td className="tabular py-1.5 text-right">
                {h.usd !== null ? usd(h.usd) : <Unknown>No price</Unknown>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length < items.length && (
        <p className="pt-2 text-sm text-muted">
          Plus {count(unpriced.length)} tokens we have no price for, not listed.
        </p>
      )}
    </>
  );
}

/** A signed-in wallet's people's-fund record. */
export function FundRewards({
  r,
  fundWallet,
}: {
  r: Rewards;
  fundWallet: string;
}) {
  return (
    <div className="space-y-3 text-sm">
      {r.swaps === 0 ? (
        <p>
          This wallet hasn&apos;t bought through UpNComing yet, so it has no
          fund rewards. Payouts go only to wallets that bought here and still
          hold.
        </p>
      ) : (
        <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[auto_1fr]">
          <dt className="text-muted">Buys through UpNComing</dt>
          <dd className="tabular">{count(r.swaps)}</dd>
          <dt className="text-muted">Fees you paid</dt>
          <dd className="tabular">
            {usd(r.feesUsd)}
            {r.unpricedSwaps > 0 && (
              <span className="text-muted">
                {" "}
                (plus {count(r.unpricedSwaps)} of {count(r.swaps)} buys with no
                price yet)
              </span>
            )}
          </dd>
          <dt className="text-muted">Paid back to you</dt>
          <dd className="tabular">
            {usd(r.paidUsd)}{" "}
            <span className="text-muted">
              of a lifetime limit of {usd(r.limitUsd)} (half the fees you paid)
            </span>
          </dd>
        </dl>
      )}
      {r.payouts.length > 0 && (
        <ul className="divide-y divide-border">
          {r.payouts.map((p) => (
            <li
              key={`${p.round}-${p.sentAt}`}
              className="flex flex-wrap justify-between gap-2 py-1.5"
            >
              <span>
                Round {p.round} · {date(p.sentAt)}
              </span>
              <span className="tabular">
                {usd(p.valueUsd)}{" "}
                <span className="text-muted">
                  in {Object.keys(p.tokens).length} token
                  {Object.keys(p.tokens).length === 1 ? "" : "s"}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted">
        From our record of buys through our Jupiter fee accounts and of payouts
        sent from the fund wallet
        {fundWallet && (
          <>
            {" "}
            <Source
              url={`https://solscan.io/account/${fundWallet}#transfers`}
            />
          </>
        )}
        . Values are in US dollars at the time each payout was sent.
      </p>
    </div>
  );
}
