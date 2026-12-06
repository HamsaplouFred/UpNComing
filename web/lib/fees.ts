/** Our swap fee settings (SPEC.md §1 "Buying and the people's fund"). Public values, inlined into the page. */
export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const REFERRAL = process.env.NEXT_PUBLIC_JUP_REFERRAL_ACCOUNT ?? "";
// Jupiter accepts 50–255 bps and keeps 20% of it.
export const FEE_BPS = Math.min(255, Math.max(50, Number(process.env.NEXT_PUBLIC_JUP_REFERRAL_FEE_BPS ?? 100) || 100));
export const FUND_WALLET = process.env.NEXT_PUBLIC_FUND_WALLET ?? "";
// Smallest and largest buy the panel accepts, in SOL.
export const MIN_SOL = 0.001;
export const MAX_SOL = 1000;
