/**
 * What a wallet holds, valued: balances from the Solana RPC, prices from DexScreener (the same
 * price source collectors/fund.py uses). A token with no price shows Unknown, never $0.
 */
import { query, num, json, ts } from "@/lib/db";
import { SOL_MINT } from "@/lib/fees";
import { solBalance, tokenBalances } from "@/lib/solana";

export const PRICES_URL = "https://api.dexscreener.com/tokens/v1/solana/";
export const NATIVE = "native"; // native SOL, priced as wrapped SOL

export type Price = { usd: number; symbol: string };
export type Holding = { mint: string; amount: number; symbol: string | null; usd: number | null };

type Pair = { baseToken?: { address?: string; symbol?: string }; priceUsd?: string; liquidity?: { usd?: number } };

/** Pure: for each base token, the price from its deepest pool. */
export function parsePairs(pairs: Pair[]): Map<string, Price> {
  const best = new Map<string, Price & { liq: number }>();
  for (const p of pairs) {
    const mint = p.baseToken?.address;
    const usd = Number(p.priceUsd);
    const liq = p.liquidity?.usd ?? 0;
    if (!mint || !(usd > 0)) continue;
    const old = best.get(mint);
    if (!old || liq > old.liq) best.set(mint, { usd, symbol: p.baseToken?.symbol ?? "", liq });
  }
  return new Map([...best].map(([m, { usd, symbol }]) => [m, { usd, symbol }]));
}

// shortcut: prices at most 120 mints (4 DexScreener calls) per wallet; spam-heavy wallets show the rest as Unknown.
const MAX_PRICED = 120;

export async function dexPrices(mints: string[], fetcher: typeof fetch = fetch): Promise<Map<string, Price>> {
  const list = [...new Set(mints)].slice(0, MAX_PRICED);
  const chunks = Array.from({ length: Math.ceil(list.length / 30) }, (_, i) => list.slice(i * 30, i * 30 + 30));
  const pages = await Promise.all(
    chunks.map(async (c) => {
      const res = await fetcher(PRICES_URL + c.join(","), { next: { revalidate: 60 } } as RequestInit);
      if (!res.ok) throw new Error(`DexScreener HTTP ${res.status}`);
      return (await res.json()) as Pair[];
    }),
  );
  return parsePairs(pages.flat());
}

// Jupiter's price API: the fallback when DexScreener gives no price (it fails from the live Worker for
// reasons we can't see; Jupiter is already reachable there for swaps).
const JUP_PRICES_URL = () => (process.env.JUP_API_KEY ? "https://api.jup.ag/price/v3?ids=" : "https://lite-api.jup.ag/price/v3?ids=");

export async function jupPrices(mints: string[], fetcher: typeof fetch = fetch): Promise<Map<string, number>> {
  const list = [...new Set(mints)].slice(0, MAX_PRICED);
  const headers: Record<string, string> = process.env.JUP_API_KEY ? { "x-api-key": process.env.JUP_API_KEY } : {};
  const pages = await Promise.all(
    Array.from({ length: Math.ceil(list.length / 50) }, (_, i) => list.slice(i * 50, i * 50 + 50)).map(async (c) => {
      const res = await fetcher(JUP_PRICES_URL() + c.join(","), { headers, next: { revalidate: 60 } } as RequestInit);
      if (!res.ok) throw new Error(`Jupiter price HTTP ${res.status}`);
      return (await res.json()) as Record<string, { usdPrice?: number } | null>;
    }),
  );
  return new Map(pages.flatMap((pg) => Object.entries(pg).flatMap(([m, v]) => (v?.usdPrice && v.usdPrice > 0 ? [[m, v.usdPrice] as const] : []))));
}

/** Balances with values. `first` mints (covered tokens) are priced first and listed first. */
export async function holdings(owner: string, first: Set<string> = new Set()): Promise<{ items: Holding[]; checkedAt: string; pricesOk: boolean }> {
  const [tokens, sol] = await Promise.all([tokenBalances(owner), solBalance(owner)]);
  const checkedAt = new Date().toISOString();
  const all = [...(sol > 0 ? [{ mint: NATIVE, amount: sol }] : []), ...tokens];
  const order = (m: string) => (first.has(m) ? 0 : 1);
  const toPrice = [SOL_MINT, ...tokens.map((t) => t.mint).sort((a, b) => order(a) - order(b))];
  let prices = new Map<string, Price>();
  let pricesOk = true;
  try {
    prices = await dexPrices(toPrice);
  } catch {
    pricesOk = false;
  }
  const missing = toPrice.filter((m) => !prices.has(m));
  if (missing.length) {
    try {
      const jup = await jupPrices(missing);
      prices = new Map([...prices, ...[...jup].map(([m, usd]) => [m, { usd, symbol: m === SOL_MINT ? "SOL" : "" }] as const)]);
      pricesOk = true;
    } catch {
      // keep what DexScreener gave; unpriced holdings show Unknown, never $0
    }
  }
  const items = all.map((b) => {
    const p = prices.get(b.mint === NATIVE ? SOL_MINT : b.mint);
    return { ...b, symbol: b.mint === NATIVE ? "SOL" : p?.symbol || null, usd: p ? b.amount * p.usd : null };
  });
  items.sort((a, b) => order(a.mint) - order(b.mint) || (b.usd ?? -1) - (a.usd ?? -1));
  return { items, checkedAt, pricesOk };
}

export type Payout = { round: string; valueUsd: number; tokens: Record<string, number>; sentAt: string | null };
export type Rewards = { swaps: number; feesUsd: number; unpricedSwaps: number; paidUsd: number; payouts: Payout[] };

/** A wallet's people's-fund record: swaps it made through us and payouts it received. */
export async function walletRewards(wallet: string): Promise<Rewards> {
  const [s] = await query(
    "SELECT COUNT(*) AS n, SUM(fee_usd) AS fees, SUM(CASE WHEN fee_usd IS NULL THEN 1 ELSE 0 END) AS unpriced FROM swaps WHERE wallet = ?",
    [wallet],
  );
  const rows = await query("SELECT round, value_usd, tokens, sent_at FROM fund_payouts WHERE wallet = ? ORDER BY sent_at DESC", [wallet]);
  const payouts = rows.map((r) => ({
    round: String(r.round),
    valueUsd: num(r.value_usd) ?? 0,
    tokens: json<Record<string, number>>(r.tokens, {}),
    sentAt: ts(r.sent_at),
  }));
  const feesUsd = num(s?.fees) ?? 0;
  return {
    swaps: num(s?.n) ?? 0,
    feesUsd,
    unpricedSwaps: num(s?.unpriced) ?? 0,
    paidUsd: payouts.reduce((t, p) => t + p.valueUsd, 0),
    payouts,
  };
}

/** Everything the fund has paid out so far. */
export async function fundTotals(): Promise<{ totalUsd: number; payouts: number; wallets: number; rounds: number; lastSentAt: string | null }> {
  const [r] = await query(
    "SELECT SUM(value_usd) AS total, COUNT(*) AS n, COUNT(DISTINCT wallet) AS wallets, COUNT(DISTINCT round) AS rounds, MAX(sent_at) AS last FROM fund_payouts",
  );
  return {
    totalUsd: num(r?.total) ?? 0,
    payouts: num(r?.n) ?? 0,
    wallets: num(r?.wallets) ?? 0,
    rounds: num(r?.rounds) ?? 0,
    lastSentAt: ts(r?.last),
  };
}
