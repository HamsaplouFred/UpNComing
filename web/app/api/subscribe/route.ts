import { NextResponse } from "next/server";
import { currentWallet } from "@/lib/auth";
import { rpc } from "@/lib/solana";
import { sameOrigin } from "@/lib/origin";
import {
  PERIOD_DAYS,
  PRICE_USDC,
  RENEW_PERIODS,
  USDC_DECIMALS,
  buildCancel,
  buildPayment,
  readUsdcAccount,
  recordPayment,
  paymentsOf,
  renewalsLeft,
  subscribedUntil,
} from "@/lib/subscription";

export const dynamic = "force-dynamic";

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/; // base58 of 64 bytes
const reply = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

/** The signed-in wallet's subscription and how many renewals its approval has left. With ?order=1, also an
 * unsigned payment for it to sign; with ?cancel=1, an unsigned revoke of the renewal approval; with ?history=1, its
 * payments and the USDC it holds. */
export async function GET(request: Request): Promise<NextResponse> {
  const wallet = await currentWallet();
  const base = { wallet, price: PRICE_USDC, days: PERIOD_DAYS, periods: RENEW_PERIODS };
  if (!wallet) return reply({ ...base, until: null, renewals: 0 });
  try {
    const q = new URL(request.url).searchParams;
    const [until, account, payments] = await Promise.all([
      subscribedUntil(wallet),
      readUsdcAccount(wallet),
      q.has("history") ? paymentsOf(wallet) : undefined,
    ]);
    const transaction = q.has("order") ? await buildPayment(wallet) : q.has("cancel") ? await buildCancel(wallet) : undefined;
    const usdc = payments && Number(account?.amount ?? 0n) / 10 ** USDC_DECIMALS;
    return reply({ ...base, until: until?.toISOString() ?? null, renewals: renewalsLeft(account), transaction, payments, usdc });
  } catch (error) {
    console.error("subscribe: read failed", error);
    return reply({ error: "Couldn't reach the network. Try again in a minute." }, 502);
  }
}

/** Record a payment the wallet signed: its base58 signature (it sent it, or this is a re-check) or the signed
 * transaction (we send it). Safe to repeat: a payment is only ever counted once. With cancel: true, only send. */
export async function POST(request: Request): Promise<NextResponse> {
  if (!sameOrigin(request)) return reply({ error: "Subscribe from the subscribe page." }, 403);
  const wallet = await currentWallet();
  if (!wallet) return reply({ error: "Sign in with your wallet first." }, 401);
  const body = (await request.json().catch(() => null)) as { signature?: unknown; signedTransaction?: unknown; cancel?: unknown } | null;
  let signature: string;
  try {
    if (typeof body?.signature === "string" && SIGNATURE.test(body.signature)) {
      signature = body.signature;
    } else if (typeof body?.signedTransaction === "string" && BASE64.test(body.signedTransaction) && body.signedTransaction.length <= 2000) {
      signature = await rpc<string>("sendTransaction", [body.signedTransaction, { encoding: "base64", preflightCommitment: "confirmed", maxRetries: 5 }]);
    } else {
      return reply({ error: "Bad payment." }, 400);
    }
  } catch (error) {
    console.error("subscribe: send failed", error);
    return reply({ error: "The payment didn't go through. Check you have enough USDC and a little SOL for the network fee." }, 422);
  }
  // A cancel (revoke) only needed sending; nothing is recorded, since renewals read the approval on-chain.
  if (body?.cancel === true) return reply({ ok: true, signature });
  try {
    if (!(await recordPayment(wallet, signature))) {
      return reply({ error: "We couldn't confirm a payment from your wallet in that transaction yet. Check again in a minute.", signature }, 422);
    }
    const until = await subscribedUntil(wallet);
    return reply({ ok: true, signature, until: until?.toISOString() ?? null });
  } catch (error) {
    console.error("subscribe: record failed", error);
    return reply({ error: "Your payment was sent but we couldn't check it yet. Check again in a minute.", signature }, 502);
  }
}
