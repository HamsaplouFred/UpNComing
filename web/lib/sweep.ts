/**
 * The hourly fee sweep (scripts/sweep.ts, run by .github/workflows/market.yml). Jupiter pays each swap fee as wrapped
 * SOL into the fee wallet's wSOL account; one sweep transaction unwraps it all, sends FUND_SHARE to the people's fund
 * and the rest to our personal wallet, and reopens the wSOL account for the next fees. The destinations are fixed
 * here, not read from settings, so the fee wallet's key (the only secret) can't be pointed anywhere else by config.
 */
import { ComputeBudgetProgram, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { FUND_SHARE, SOL_MINT } from "@/lib/fees";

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
