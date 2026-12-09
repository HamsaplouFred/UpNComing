/**
 * The hourly fee sweep: unwraps the fee wallet's wSOL fees and pays 60% to our personal wallet, 40% to the fund
 * (lib/sweep.ts). Run by .github/workflows/market.yml with FEE_WALLET_KEY, the fee wallet's private key (Phantom's
 * base58 export, or a JSON array of 64 bytes). Keep only gas money in that wallet: the key is the one secret here.
 * Run by hand: FEE_WALLET_KEY=... bun scripts/sweep.ts
 */
import { Keypair } from "@solana/web3.js";
import { base58Decode } from "../lib/bytes";
import { execute } from "../lib/jupiter";
import { rpc } from "../lib/solana";
import { FEE_WALLET, MIN_SWEEP_LAMPORTS, sweepSplit, sweepTx, wsolAccount } from "../lib/sweep";

function keypair(raw: string): Keypair {
  const t = raw.trim();
  const bytes = t.startsWith("[") ? Uint8Array.from(JSON.parse(t) as number[]) : base58Decode(t);
  if (bytes.length !== 64) throw new Error(`expected a 64-byte key, got ${bytes.length} bytes`);
  return Keypair.fromSecretKey(bytes);
}

async function main(): Promise<number> {
  const raw = process.env.FEE_WALLET_KEY;
  if (!raw) {
    console.log("FEE_WALLET_KEY not set: skipping the fee sweep");
    return 0;
  }
  let key: Keypair;
  try {
    key = keypair(raw);
  } catch (e) {
    console.error(`FEE_WALLET_KEY isn't a valid key: ${e instanceof Error ? e.message : e}`);
    return 1;
  }
  if (key.publicKey.toBase58() !== FEE_WALLET) {
    console.error(`FEE_WALLET_KEY is the key of ${key.publicKey.toBase58()}, not the fee wallet ${FEE_WALLET}`);
    return 1;
  }
  const account = wsolAccount(FEE_WALLET).toBase58();
  const bal = await rpc<{ value: { amount: string } }>("getTokenAccountBalance", [account]).catch(() => null);
  const lamports = Number(bal?.value.amount ?? 0);
  if (lamports < MIN_SWEEP_LAMPORTS) {
    console.log(`${lamports} lamports of wSOL fees in ${account}, under ${MIN_SWEEP_LAMPORTS}: nothing to sweep`);
    return 0;
  }
  const { value } = await rpc<{ value: { blockhash: string } }>("getLatestBlockhash", [{ commitment: "confirmed" }]);
  const tx = sweepTx(lamports, value.blockhash);
  tx.sign(key);
  const r = await execute(tx.serialize().toString("base64"));
  const { personal, fund } = sweepSplit(lamports);
  if (!r.ok) {
    console.error(`Sweep failed: ${r.error} ${r.signature ? `https://solscan.io/tx/${r.signature}` : ""}`);
    return 1;
  }
  console.log(`Swept ${lamports / 1e9} SOL of fees: ${personal / 1e9} to us, ${fund / 1e9} to the fund. https://solscan.io/tx/${r.signature}`);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    console.error(`Sweep failed: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
