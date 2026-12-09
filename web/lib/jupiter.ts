/**
 * Jupiter Swap V2 /build (developers.jup.ag/docs/swap/build): returns the swap as instructions, with our fee taken
 * inside Jupiter's own swap step (platformFeeBps into feeAccount, a wrapped-SOL account of FEE_OWNER). Jupiter
 * charges no fee of its own on /build. We assemble the transaction, the visitor's wallet signs (and usually sends)
 * it. A swap with no extra transfers reads as a plain Jupiter swap to wallet safety checks. We never hold a key.
 */
import {
  AddressLookupTableAccount,
  ComputeBudgetProgram,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { base58Encode } from "@/lib/bytes";
import { FEE_BPS, FEE_OWNER, SOL_MINT } from "@/lib/fees";
import { rpc } from "@/lib/solana";

const BASE = () => (process.env.JUP_API_KEY ? "https://api.jup.ag/swap/v2" : "https://lite-api.jup.ag/swap/v2");
const headers = (): Record<string, string> =>
  process.env.JUP_API_KEY ? { "x-api-key": process.env.JUP_API_KEY } : {};
// Most a buy may move from the quoted price.
const MAX_SLIPPAGE_BPS = 300;
const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const SYSTEM_PROGRAM = new PublicKey("11111111111111111111111111111111");
const MAX_CU = 1_400_000;

export type Order = { transaction: string; inAmount: string; outAmount: string; feeBps: number };

type Ix = { programId: string; accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[]; data: string };
export type Build = {
  inAmount?: string;
  outAmount?: string;
  computeBudgetInstructions?: Ix[];
  otherInstructions?: Ix[];
  setupInstructions?: Ix[];
  swapInstruction?: Ix;
  cleanupInstruction?: Ix | null;
  addressesByLookupTableAddress?: Record<string, string[]> | null;
  blockhashWithMetadata?: { blockhash: number[] };
  error?: string;
  errorMessage?: string;
};

/** The wrapped-SOL account the fee is paid into: FEE_OWNER's associated token account. */
export function feeAccount(owner = FEE_OWNER): PublicKey {
  const o = new PublicKey(owner);
  return PublicKey.findProgramAddressSync([o.toBuffer(), TOKEN_PROGRAM.toBuffer(), new PublicKey(SOL_MINT).toBuffer()], ATA_PROGRAM)[0];
}

const ix = (i: Ix) =>
  new TransactionInstruction({
    programId: new PublicKey(i.programId),
    keys: i.accounts.map((a) => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })),
    data: Buffer.from(i.data, "base64"),
  });

/** Creates the fee account if it's missing; a no-op when it exists. Only added on the very first buy. */
function createFeeAccount(payer: PublicKey): TransactionInstruction {
  return new TransactionInstruction({
    programId: ATA_PROGRAM,
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: feeAccount(), isSigner: false, isWritable: true },
      { pubkey: new PublicKey(FEE_OWNER), isSigner: false, isWritable: false },
      { pubkey: new PublicKey(SOL_MINT), isSigner: false, isWritable: false },
      { pubkey: SYSTEM_PROGRAM, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([1]), // CreateIdempotent
  });
}

/** Pure: Jupiter's instructions as one unsigned v0 transaction, with a compute limit and, if needed, the fee account. */
export function assemble(o: { build: Build; taker: string; cuLimit: number; createFee: boolean }): Uint8Array {
  const b = o.build;
  const payer = new PublicKey(o.taker);
  const tables = Object.entries(b.addressesByLookupTableAddress ?? {}).map(
    ([key, addresses]) =>
      new AddressLookupTableAccount({
        key: new PublicKey(key),
        state: { deactivationSlot: BigInt("18446744073709551615"), lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: addresses.map((a) => new PublicKey(a)) },
      }),
  );
  const instructions = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: o.cuLimit }),
    ...(b.computeBudgetInstructions ?? []).map(ix),
    ...(o.createFee ? [createFeeAccount(payer)] : []),
    ...[...(b.otherInstructions ?? []), ...(b.setupInstructions ?? []), b.swapInstruction!, ...(b.cleanupInstruction ? [b.cleanupInstruction] : [])].map(ix),
  ];
  const blockhash = base58Encode(Uint8Array.from(b.blockhashWithMetadata!.blockhash));
  const message = new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions }).compileToV0Message(tables);
  return new VersionedTransaction(message).serialize();
}

async function jup<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as T & { error?: string; errorMessage?: string };
  if (!res.ok) throw new Error(body.errorMessage || body.error || `Jupiter HTTP ${res.status}`);
  return body;
}

export async function order(o: { mint: string; lamports: number; taker: string }, fetcher: typeof fetch = fetch): Promise<Order> {
  if (!FEE_OWNER) throw new Error("The swap fee account isn't set up.");
  const q = new URLSearchParams({
    inputMint: SOL_MINT,
    outputMint: o.mint,
    amount: String(o.lamports),
    taker: o.taker,
    slippageBps: String(MAX_SLIPPAGE_BPS),
    computeUnitPricePercentile: "high",
    // Leaves room in the 1232-byte transaction for the compute limit and, once, the fee account.
    maxAccounts: "54",
  });
  if (FEE_BPS > 0) {
    q.set("platformFeeBps", String(FEE_BPS));
    q.set("feeAccount", feeAccount().toBase58());
  }
  const [build, existing] = await Promise.all([
    fetcher(`${BASE()}/build?${q}`, { headers: headers(), cache: "no-store" }).then((r) => jup<Build>(r)),
    FEE_BPS > 0 ? rpc<{ value: unknown }>("getAccountInfo", [feeAccount().toBase58(), { encoding: "base64", dataSlice: { offset: 0, length: 0 } }], fetcher) : null,
  ]);
  if (!build.swapInstruction || !build.blockhashWithMetadata) throw new Error(build.errorMessage || "Jupiter found no route for this swap.");
  const createFee = FEE_BPS > 0 && !existing?.value;
  // Simulate once at the maximum to size the compute limit (Jupiter's /build leaves it to us).
  const trial = Buffer.from(assemble({ build, taker: o.taker, cuLimit: MAX_CU, createFee })).toString("base64");
  const sim = await rpc<{ value: { err: unknown; unitsConsumed?: number } }>(
    "simulateTransaction",
    [trial, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" }],
    fetcher,
  );
  if (sim.value.err) throw new Error("This swap would fail right now (price moved or not enough SOL). Try again.");
  const cuLimit = Math.min(MAX_CU, Math.ceil((sim.value.unitsConsumed ?? 300_000) * 1.2) + 10_000);
  const tx = assemble({ build, taker: o.taker, cuLimit, createFee });
  return {
    transaction: Buffer.from(tx).toString("base64"),
    inAmount: String(o.lamports),
    outAmount: String(build.outAmount ?? "0"),
    feeBps: FEE_BPS,
  };
}

/** True when a signed transaction pays our fee account, so /execute only relays our own swaps. */
export function paysOurFees(signed: Uint8Array): boolean {
  if (!FEE_OWNER) return false;
  const keys = VersionedTransaction.deserialize(signed).message.staticAccountKeys.map((k) => k.toBase58());
  return keys.includes(feeAccount().toBase58());
}

export type Executed = { ok: boolean; signature: string | null; error: string | null };

/** Send a wallet-signed swap through our RPC and wait for it to confirm. */
export async function execute(signedBase64: string, fetcher: typeof fetch = fetch, pollMs = 1500): Promise<Executed> {
  const signature = await rpc<string>(
    "sendTransaction",
    [signedBase64, { encoding: "base64", skipPreflight: false, preflightCommitment: "confirmed", maxRetries: 5 }],
    fetcher,
  );
  return confirm(signature, fetcher, pollMs);
}

/** Wait up to ~45 s for a sent swap to confirm. */
export async function confirm(signature: string, fetcher: typeof fetch = fetch, pollMs = 1500): Promise<Executed> {
  for (let i = 0; i < 30; i++) {
    const r = await rpc<{ value: ({ confirmationStatus?: string; err: unknown } | null)[] }>(
      "getSignatureStatuses",
      [[signature]],
      fetcher,
    );
    const s = r.value[0];
    if (s?.err) return { ok: false, signature, error: "The swap failed on-chain (price moved or not enough SOL)." };
    if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) return { ok: true, signature, error: null };
    await new Promise((res) => setTimeout(res, pollMs));
  }
  return { ok: false, signature, error: "Not confirmed yet. Check Solscan before trying again." };
}
