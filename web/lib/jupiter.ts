/**
 * Jupiter Swap API v2 (developers.jup.ag/docs/swap): GET /order builds a swap transaction with our
 * referral fee; the visitor's wallet signs it; POST /execute lands it. Server-only, so the API key
 * stays secret. We never see or hold a private key.
 */
import { FEE_BPS, REFERRAL, SOL_MINT } from "@/lib/fees";

const BASE = () => process.env.JUP_API_BASE || "https://api.jup.ag/swap/v2";
const headers = (): Record<string, string> =>
  process.env.JUP_API_KEY ? { "x-api-key": process.env.JUP_API_KEY } : {};

export type Order = { transaction: string; requestId: string; inAmount: string; outAmount: string; feeBps: number | null };

async function jup<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as T & { error?: string; errorMessage?: string };
  if (!res.ok) throw new Error(body.errorMessage || body.error || `Jupiter HTTP ${res.status}`);
  return body;
}

export async function order(o: { mint: string; lamports: number; taker: string }, fetcher: typeof fetch = fetch): Promise<Order> {
  const p = new URLSearchParams({ inputMint: SOL_MINT, outputMint: o.mint, amount: String(o.lamports), taker: o.taker });
  if (REFERRAL) {
    p.set("referralAccount", REFERRAL);
    p.set("referralFee", String(FEE_BPS));
  }
  const body = await jup<Partial<Order> & { errorMessage?: string }>(
    await fetcher(`${BASE()}/order?${p}`, { headers: headers(), cache: "no-store" }),
  );
  if (!body.transaction || !body.requestId) throw new Error(body.errorMessage || "Jupiter found no route for this swap.");
  return {
    transaction: body.transaction,
    requestId: body.requestId,
    inAmount: String(body.inAmount ?? o.lamports),
    outAmount: String(body.outAmount ?? "0"),
    feeBps: body.feeBps ?? null,
  };
}

export type Executed = { status: string; signature?: string; code?: number; outputAmountResult?: string; error?: string };

export async function execute(signedTransaction: string, requestId: string, fetcher: typeof fetch = fetch): Promise<Executed> {
  const res = await fetcher(`${BASE()}/execute`, {
    method: "POST",
    headers: { ...headers(), "content-type": "application/json" },
    body: JSON.stringify({ signedTransaction, requestId }),
    cache: "no-store",
  });
  return jup<Executed>(res);
}
