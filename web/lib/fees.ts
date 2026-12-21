/** Our swap fee settings (SPEC.md §1 "Buying and the people's fund"). Public values, inlined into the page. */
export const SOL_MINT = "So11111111111111111111111111111111111111112";
// The fee, in basis points of the SOL the buyer pays. Default 200 = 2% (lowered from 5% on 2026-12-21). Jupiter takes it inside its own swap
// (a platform fee) and charges none of its own on /build.
export const FEE_BPS = Math.min(1000, Math.max(0, Number(process.env.NEXT_PUBLIC_FEE_BPS ?? 200) || 0));
// The people's fund wallet (/fund reads its balance on-chain).
export const FUND_WALLET = process.env.NEXT_PUBLIC_FUND_WALLET ?? "";
// Who the fee goes to: the owner of the wrapped-SOL account Jupiter pays the fee into (our wallet in production).
// The fee sweep (lib/sweep.ts, every 5 minutes) then pays FUND_SHARE of it to the fund. Unset = the fund wallet.
export const FEE_OWNER = process.env.NEXT_PUBLIC_FEE_OWNER || FUND_WALLET;
export const FUND_SHARE = 0.4; // keep in step with collectors/fund.py FUND_SHARE
// Smallest and largest buy the panel accepts, in SOL.
export const MIN_SOL = 0.001;
export const MAX_SOL = 1000;
