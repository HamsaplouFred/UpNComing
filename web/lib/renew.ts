/**
 * Renews Ask subscriptions, run every 5 minutes by the fee-sweep Worker. A subscriber whose cover ends within
 * the next hour (or ended in the last day) and whose USDC account still approves the fee wallet is charged
 * PRICE_USDC by the fee wallet, as the approved delegate, and gets PERIOD_DAYS more. A revoked approval, an
 * approval used up, or too little USDC means no charge: the subscription just ends.
 */
import { ComputeBudgetProgram, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import { confirm } from "@/lib/jupiter";
import { execute, query, ts } from "@/lib/db";
import { rpc } from "@/lib/solana";
import {
  ATA_PROGRAM,
  PAY_TO,
  PRICE_RAW,
  PRICE_USDC,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  USDC,
  USDC_DECIMALS,
  coveredUntil,
  readUsdcAccount,
  renewalsLeft,
  type UsdcAccount,
} from "@/lib/subscription";
import { FEE_WALLET, feeWalletKey } from "@/lib/sweep";

const HOUR = 3_600_000;
const usdcOf = (owner: PublicKey) => PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), USDC.toBuffer()], ATA_PROGRAM)[0];

/** Pure: the wallets due a renewal now, from every payment row. */
export function dueWallets(rows: { wallet: string; at: Date }[], now = new Date()): string[] {
  const byWallet = Map.groupBy(rows, (r) => r.wallet);
  return [...byWallet].filter(([, paid]) => {
    const until = coveredUntil(paid.map((p) => p.at))!.getTime();
    return until <= now.getTime() + HOUR && until > now.getTime() - 24 * HOUR;
  }).map(([wallet]) => wallet);
}

/** Pure: true when the account approves the fee wallet for a renewal and holds enough USDC for it. */
export const canCharge = (a: UsdcAccount | null): boolean => renewalsLeft(a) > 0 && (a?.amount ?? 0n) >= PRICE_RAW;

/** Pure: the renewal charge, unsigned; the fee wallet pays the network fee and signs as the approved delegate. */
export function renewalTx(wallet: string, blockhash: string): Transaction {
  const fee = new PublicKey(FEE_WALLET);
  const to = new PublicKey(PAY_TO);
  const data = Buffer.alloc(10);
  data.writeUInt8(12, 0); // TransferChecked
  data.writeBigUInt64LE(PRICE_RAW, 1);
  data.writeUInt8(USDC_DECIMALS, 9);
  return new Transaction({ feePayer: fee, recentBlockhash: blockhash }).add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: 60_000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000 }),
    new TransactionInstruction({
      programId: ATA_PROGRAM,
      keys: [
        { pubkey: fee, isSigner: true, isWritable: true },
        { pubkey: usdcOf(to), isSigner: false, isWritable: true },
        { pubkey: to, isSigner: false, isWritable: false },
        { pubkey: USDC, isSigner: false, isWritable: false },
        { pubkey: SYSTEM_PROGRAM, isSigner: false, isWritable: false },
        { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false },
      ],
      data: Buffer.from([1]), // CreateIdempotent
    }),
    new TransactionInstruction({
      programId: TOKEN_PROGRAM,
      keys: [
        { pubkey: usdcOf(new PublicKey(wallet)), isSigner: false, isWritable: true },
        { pubkey: USDC, isSigner: false, isWritable: false },
        { pubkey: usdcOf(to), isSigner: false, isWritable: true },
        { pubkey: fee, isSigner: true, isWritable: false },
      ],
      data,
    }),
  );
}

async function renewOne(wallet: string, rawKey: string): Promise<string> {
  if (!canCharge(await readUsdcAccount(wallet))) return `${wallet}: not renewing (cancelled, approval used up, or not enough USDC)`;
  const { value } = await rpc<{ value: { blockhash: string } }>("getLatestBlockhash", [{ commitment: "confirmed" }]);
  const tx = renewalTx(wallet, value.blockhash);
  tx.sign(feeWalletKey(rawKey));
  const signature = await rpc<string>("sendTransaction", [tx.serialize().toString("base64"), { encoding: "base64", preflightCommitment: "confirmed", maxRetries: 5 }]);
  // Recorded before confirming, so a slow confirmation can't make the next run charge twice. If it fails on-chain
  // the row is removed; if it never confirms, the subscriber keeps the week (never double-charged).
  await execute("INSERT INTO ask_passes (signature, wallet, usdc, at) VALUES (?, ?, ?, ?) ON CONFLICT (signature) DO NOTHING", [signature, wallet, PRICE_USDC, new Date()]);
  const r = await confirm(signature);
  if (r.ok) return `${wallet}: renewed https://solscan.io/tx/${signature}`;
  const status = await rpc<{ value: ({ err: unknown } | null)[] }>("getSignatureStatuses", [[signature]]);
  if (status.value[0]?.err) {
    await execute("DELETE FROM ask_passes WHERE signature = ?", [signature]);
    return `${wallet}: renewal failed on-chain https://solscan.io/tx/${signature}`;
  }
  return `${wallet}: renewal sent, not confirmed yet https://solscan.io/tx/${signature}`;
}

/** One renewal run. Returns what it did, one line per due wallet; one wallet failing doesn't stop the others. */
export async function runRenewals(rawKey: string, now = new Date()): Promise<string> {
  // shortcut: reads every payment row each run; filter in SQL by recent `at` once there are thousands of subscribers.
  const rows = await query<{ wallet: unknown; at: unknown }>("SELECT wallet, at FROM ask_passes");
  const due = dueWallets(rows.map((r) => ({ wallet: String(r.wallet), at: new Date(ts(r.at) ?? 0) })), now);
  if (!due.length) return "No Ask subscriptions due for renewal";
  const lines = [];
  for (const wallet of due) lines.push(await renewOne(wallet, rawKey).catch((e: unknown) => `${wallet}: error ${e instanceof Error ? e.message : e}`));
  return lines.join("\n");
}
