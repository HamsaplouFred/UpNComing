/** Our swap fee settings (SPEC.md §1 "Buying and the people's fund"). Public values, inlined into the page. */
export const SOL_MINT = "So11111111111111111111111111111111111111112";
// The fee, in basis points of the SOL the buyer pays. Default 500 = 5%.
export const FEE_BPS = Math.min(1000, Math.max(0, Number(process.env.NEXT_PUBLIC_FEE_BPS ?? 500) || 0));
// Our share of each fee is sent here in the swap transaction itself.
export const FEE_WALLET = process.env.NEXT_PUBLIC_FEE_WALLET ?? "";
// The people's fund gets FUND_SHARE of each fee, also in the swap transaction itself.
export const FUND_WALLET = process.env.NEXT_PUBLIC_FUND_WALLET ?? "";
export const FUND_SHARE = 0.4; // keep in step with collectors/fund.py FUND_SHARE
// Smallest and largest buy the panel accepts, in SOL.
export const MIN_SOL = 0.001;
export const MAX_SOL = 1000;

/** How the SOL the buyer pays splits: what is swapped, our cut, the fund's cut. Sums to `lamports`. */
export function feeSplit(lamports: number): { swap: number; ours: number; fund: number } {
  const fee = Math.floor((lamports * FEE_BPS) / 10_000);
  const fund = Math.floor(fee * FUND_SHARE);
  return { swap: lamports - fee, ours: fee - fund, fund };
}
