/**
 * Unlimited Ask: a signed-in wallet pays PRICE_USDC in USDC to PAY_TO, and gets PERIOD_DAYS of unlimited
 * questions per payment. We build the transfer, the wallet signs it, and we read it back on-chain before
 * counting it. The same transaction lets the fee wallet take PRICE_USDC per period for up to RENEW_PERIODS
 * more periods (an SPL token approval), which the 5-minute job uses to renew (lib/renew.ts); revoking that
 * approval cancels. Each payment is one row in ask_passes (keyed by its signature, so it counts once); how long
 * a wallet is covered is worked out from its payments, so nothing derived is stored.
 */
import { PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { execute as dbExecute, query, ts } from "@/lib/db";
import { rpc } from "@/lib/solana";
import { FEE_WALLET } from "@/lib/sweep";

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const USDC_DECIMALS = 6;
export const PRICE_USDC = Number(process.env.ASK_PRICE_USDC || 1.99);
export const PERIOD_DAYS = Number(process.env.ASK_PERIOD_DAYS || 7);
export const PRICE_RAW = BigInt(Math.round(PRICE_USDC * 10 ** USDC_DECIMALS));
// How many renewals one subscribe approves; after that the subscriber pays again by hand.
export const RENEW_PERIODS = Number(process.env.ASK_RENEW_PERIODS || 52);
const DAY_MS = 86_400_000;

// Subscriptions are paid to the fee wallet, fixed here like the sweep's destinations, so the renewal job (which
// holds that wallet's key) and the site can never disagree about where the money goes.
export const PAY_TO = FEE_WALLET;

const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const SYSTEM_PROGRAM = new PublicKey("11111111111111111111111111111111");
export const USDC = new PublicKey(USDC_MINT);
export { ATA_PROGRAM, TOKEN_PROGRAM, SYSTEM_PROGRAM, USDC_DECIMALS };

export const usdcAccount = (owner: PublicKey) =>
  PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), USDC.toBuffer()], ATA_PROGRAM)[0];

/** Pure: one unsigned transfer of PRICE_USDC from `wallet` to PAY_TO (creating PAY_TO's USDC account if missing),
 * plus the approval that lets the fee wallet renew it RENEW_PERIODS times. */
export function paymentTransaction(wallet: string, blockhash: string, to = PAY_TO): Uint8Array {
  const payer = new PublicKey(wallet);
  const owner = new PublicKey(to);
  const dest = usdcAccount(owner);
  const createDest = new TransactionInstruction({
    programId: ATA_PROGRAM,
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: dest, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: false },
      { pubkey: USDC, isSigner: false, isWritable: false },
      { pubkey: SYSTEM_PROGRAM, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([1]), // CreateIdempotent: a no-op once it exists
  });
  const data = Buffer.alloc(10);
  data.writeUInt8(12, 0); // TransferChecked
  data.writeBigUInt64LE(PRICE_RAW, 1);
  data.writeUInt8(USDC_DECIMALS, 9);
  const transfer = new TransactionInstruction({
    programId: TOKEN_PROGRAM,
    keys: [
      { pubkey: usdcAccount(payer), isSigner: false, isWritable: true },
      { pubkey: USDC, isSigner: false, isWritable: false },
      { pubkey: dest, isSigner: false, isWritable: true },
      { pubkey: payer, isSigner: true, isWritable: false },
    ],
    data,
  });
  const approval = Buffer.alloc(10);
  approval.writeUInt8(13, 0); // ApproveChecked: replaces any earlier approval on this USDC account
  approval.writeBigUInt64LE(PRICE_RAW * BigInt(RENEW_PERIODS), 1);
  approval.writeUInt8(USDC_DECIMALS, 9);
  const approve = new TransactionInstruction({
    programId: TOKEN_PROGRAM,
    keys: [
      { pubkey: usdcAccount(payer), isSigner: false, isWritable: true },
      { pubkey: USDC, isSigner: false, isWritable: false },
      { pubkey: new PublicKey(FEE_WALLET), isSigner: false, isWritable: false },
      { pubkey: payer, isSigner: true, isWritable: false },
    ],
    data: approval,
  });
  const message = new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: [createDest, transfer, approve] }).compileToV0Message();
  return new VersionedTransaction(message).serialize();
}

/** Pure: revoke the renewal approval, which cancels renewing. Signed by the wallet alone. */
export function cancelTransaction(wallet: string, blockhash: string): Uint8Array {
  const owner = new PublicKey(wallet);
  const revoke = new TransactionInstruction({
    programId: TOKEN_PROGRAM,
    keys: [
      { pubkey: usdcAccount(owner), isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
    data: Buffer.from([5]), // Revoke
  });
  return new VersionedTransaction(new TransactionMessage({ payerKey: owner, recentBlockhash: blockhash, instructions: [revoke] }).compileToV0Message()).serialize();
}

async function latestBlockhash(fetcher: typeof fetch): Promise<string> {
  return (await rpc<{ value: { blockhash: string } }>("getLatestBlockhash", [{ commitment: "confirmed" }], fetcher)).value.blockhash;
}

export async function buildPayment(wallet: string, fetcher: typeof fetch = fetch): Promise<string> {
  return Buffer.from(paymentTransaction(wallet, await latestBlockhash(fetcher))).toString("base64");
}

export async function buildCancel(wallet: string, fetcher: typeof fetch = fetch): Promise<string> {
  return Buffer.from(cancelTransaction(wallet, await latestBlockhash(fetcher))).toString("base64");
}

export type UsdcAccount = { amount: bigint; delegate: string | null; delegated: bigint };

/** The wallet's USDC account as the token program sees it, or null when it has none. */
export async function readUsdcAccount(wallet: string, fetcher: typeof fetch = fetch): Promise<UsdcAccount | null> {
  type Info = { tokenAmount: { amount: string }; delegate?: string; delegatedAmount?: { amount: string } };
  const r = await rpc<{ value: { data: { parsed: { info: Info } } } | null }>(
    "getAccountInfo",
    [usdcAccount(new PublicKey(wallet)).toBase58(), { encoding: "jsonParsed", commitment: "confirmed" }],
    fetcher,
  );
  const info = r.value?.data.parsed.info;
  if (!info) return null;
  return { amount: BigInt(info.tokenAmount.amount), delegate: info.delegate ?? null, delegated: BigInt(info.delegatedAmount?.amount ?? "0") };
}

/** Pure: how many more renewals the wallet's approval allows (0 = it won't renew). */
export const renewalsLeft = (a: UsdcAccount | null): number =>
  a && a.delegate === FEE_WALLET ? Number(a.delegated / PRICE_RAW) : 0;

type TokenBalance = { owner?: string; mint: string; uiTokenAmount: { amount: string } };
export type ParsedTx = {
  blockTime?: number | null;
  meta: { err: unknown; preTokenBalances?: TokenBalance[]; postTokenBalances?: TokenBalance[] } | null;
  transaction: { message: { accountKeys: { pubkey: string; signer: boolean }[] } };
};

/** Pure: true when `wallet` signed and paid this transaction and PAY_TO's USDC went up by at least the price. */
export function isPayment(tx: ParsedTx | null, wallet: string, to = PAY_TO): boolean {
  if (!tx?.meta || tx.meta.err) return false;
  const payer = tx.transaction.message.accountKeys[0];
  if (payer?.pubkey !== wallet || !payer.signer) return false;
  const usdcOf = (list: TokenBalance[] = []) =>
    list.filter((b) => b.owner === to && b.mint === USDC_MINT).reduce((sum, b) => sum + BigInt(b.uiTokenAmount.amount), 0n);
  return usdcOf(tx.meta.postTokenBalances) - usdcOf(tx.meta.preTokenBalances) >= PRICE_RAW;
}

/** Pure: when a wallet's cover ends, from its payment times. Each payment adds PERIOD_DAYS, starting when it
 * was paid or when the earlier cover ends, whichever is later. */
export function coveredUntil(paidAt: Date[]): Date | null {
  let until = 0;
  for (const at of [...paidAt].sort((a, b) => a.getTime() - b.getTime())) until = Math.max(until, at.getTime()) + PERIOD_DAYS * DAY_MS;
  return until ? new Date(until) : null;
}

/** When this wallet's unlimited questions end, or null if it isn't subscribed now. */
export async function subscribedUntil(wallet: string, now = new Date()): Promise<Date | null> {
  const rows = await query<{ at: unknown }>("SELECT at FROM ask_passes WHERE wallet = ?", [wallet]);
  const until = coveredUntil(rows.map((r) => new Date(ts(r.at) ?? 0)));
  return until && until > now ? until : null;
}

/** This wallet's payments, newest first. */
export async function paymentsOf(wallet: string): Promise<{ signature: string; usdc: number; at: string }[]> {
  const rows = await query<{ signature: unknown; usdc: unknown; at: unknown }>("SELECT signature, usdc, at FROM ask_passes WHERE wallet = ? ORDER BY at DESC", [wallet]);
  return rows.map((r) => ({ signature: String(r.signature), usdc: Number(r.usdc), at: ts(r.at) ?? "" }));
}

/** Read a payment on-chain (retrying while it confirms) and record it once. False if it isn't a valid payment. */
export async function recordPayment(wallet: string, signature: string, fetcher: typeof fetch = fetch, pollMs = 1500): Promise<boolean> {
  let tx: ParsedTx | null = null;
  for (let i = 0; i < 20 && !tx; i++) {
    tx = await rpc<ParsedTx | null>("getTransaction", [signature, { encoding: "jsonParsed", commitment: "confirmed", maxSupportedTransactionVersion: 0 }], fetcher);
    if (!tx) await new Promise((res) => setTimeout(res, pollMs));
  }
  if (!isPayment(tx, wallet)) return false;
  const at = tx?.blockTime ? new Date(tx.blockTime * 1000) : new Date();
  await dbExecute("INSERT INTO ask_passes (signature, wallet, usdc, at) VALUES (?, ?, ?, ?) ON CONFLICT (signature) DO NOTHING", [
    signature,
    wallet,
    PRICE_USDC,
    at,
  ]);
  return true;
}
