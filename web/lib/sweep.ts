/**
 * The fee sweep, run every 5 minutes by the fee-sweep Worker (workers/sweep.ts; by hand: scripts/sweep.ts). Jupiter pays each swap fee as wrapped
 * SOL into the fee wallet's wSOL account; one sweep transaction unwraps it all, sends FUND_SHARE to the people's fund
 * and the rest to our personal wallet, and reopens the wSOL account for the next fees. The destinations are fixed
 * here, not read from settings, so the fee wallet's key (the only secret) can't be pointed anywhere else by config.
 */
import { ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { base58Decode } from "@/lib/bytes";
import { FUND_SHARE, SOL_MINT } from "@/lib/fees";
import { execute } from "@/lib/jupiter";
import { rpc } from "@/lib/solana";

export const FEE_WALLET = "4bggahoQ8XM3eD79urk1sWvH1kX4Fk8MZJg5btjFcEjD"; // Jupiter pays fees here; its key sweeps
export const PERSONAL_WALLET = "7R8gFcAKX278JhrN2B8fr2wwUU6zfJJDBN9hJPLGuRmW"; // gets 1 - FUND_SHARE
export const FUND = "AoPwnM8nFQyy2Ey9jU6TdVS5YjAcHSPsYF2hhQ3YtqXm"; // the people's fund, gets FUND_SHARE
// Below this much wSOL a sweep isn't worth its network fee.
export const MIN_SWEEP_LAMPORTS = 1_000_000; // 0.001 SOL

const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

export function wsolAccount(owner: string): PublicKey {
  return PublicKey.findProgramAddressSync([new PublicKey(owner).toBuffer(), TOKEN_PROGRAM.toBuffer(), new PublicKey(SOL_MINT).toBuffer()], ATA_PROGRAM)[0];
}

/** How the swept fees split. The fund's part rounds down; nothing is lost. */
export function sweepSplit(lamports: number): { personal: number; fund: number } {
  const fund = Math.floor(lamports * FUND_SHARE);
  return { personal: lamports - fund, fund };
}

/** Pure: the sweep transaction for `lamports` of wSOL fees, unsigned. */
export function sweepTx(lamports: number, blockhash: string): Transaction {
  const owner = new PublicKey(FEE_WALLET);
  const account = wsolAccount(FEE_WALLET);
  const { personal, fund } = sweepSplit(lamports);
  const tx = new Transaction({ feePayer: owner, recentBlockhash: blockhash });
  tx.add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: 60_000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000 }),
    // CloseAccount: every lamport in the wSOL account (the fees plus its rent) comes back to the fee wallet as SOL.
    new TransactionInstruction({
      programId: TOKEN_PROGRAM,
      keys: [
        { pubkey: account, isSigner: false, isWritable: true },
        { pubkey: owner, isSigner: false, isWritable: true },
        { pubkey: owner, isSigner: true, isWritable: false },
      ],
      data: Buffer.from([9]),
    }),
    SystemProgram.transfer({ fromPubkey: owner, toPubkey: new PublicKey(PERSONAL_WALLET), lamports: personal }),
    SystemProgram.transfer({ fromPubkey: owner, toPubkey: new PublicKey(FUND), lamports: fund }),
    // Reopen the wSOL account (CreateIdempotent), paying its rent back, so Jupiter's next fee has somewhere to land.
    new TransactionInstruction({
      programId: ATA_PROGRAM,
      keys: [
        { pubkey: owner, isSigner: true, isWritable: true },
        { pubkey: account, isSigner: false, isWritable: true },
        { pubkey: owner, isSigner: false, isWritable: false },
        { pubkey: new PublicKey(SOL_MINT), isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false },
      ],
      data: Buffer.from([1]),
    }),
  );
  return tx;
}

/** The fee wallet's key: Phantom's base58 export, or a JSON array of 64 bytes. */
export function feeWalletKey(raw: string): Keypair {
  const t = raw.trim();
  const bytes = t.startsWith("[") ? Uint8Array.from(JSON.parse(t) as number[]) : base58Decode(t);
  if (bytes.length !== 64) throw new Error(`expected a 64-byte key, got ${bytes.length} bytes`);
  const key = Keypair.fromSecretKey(bytes);
  if (key.publicKey.toBase58() !== FEE_WALLET) throw new Error(`that is the key of ${key.publicKey.toBase58()}, not the fee wallet ${FEE_WALLET}`);
  return key;
}

/** One sweep: pays out the fee wallet's wSOL fees if there are at least MIN_SWEEP_LAMPORTS. Returns what it did; throws on failure. */
export async function runSweep(rawKey: string): Promise<string> {
  const key = feeWalletKey(rawKey);
  const account = wsolAccount(FEE_WALLET).toBase58();
  // A missing account (no fee has opened it yet) reads as 0; any other RPC failure must surface, not read as 0.
  const bal = await rpc<{ value: { amount: string } }>("getTokenAccountBalance", [account]).catch((e: unknown) => {
    if (e instanceof Error && /could not find account/i.test(e.message)) return null;
    throw e;
  });
  const lamports = Number(bal?.value.amount ?? 0);
  if (lamports < MIN_SWEEP_LAMPORTS) return `${lamports} lamports of wSOL fees in ${account}, under ${MIN_SWEEP_LAMPORTS}: nothing to sweep`;
  const { value } = await rpc<{ value: { blockhash: string } }>("getLatestBlockhash", [{ commitment: "confirmed" }]);
  const tx = sweepTx(lamports, value.blockhash);
  tx.sign(key);
  const r = await execute(tx.serialize().toString("base64"));
  if (!r.ok) throw new Error(`sweep failed: ${r.error}${r.signature ? ` https://solscan.io/tx/${r.signature}` : ""}`);
  const { personal, fund } = sweepSplit(lamports);
  return `Swept ${lamports / 1e9} SOL of fees: ${personal / 1e9} to us, ${fund / 1e9} to the fund. https://solscan.io/tx/${r.signature}`;
}
