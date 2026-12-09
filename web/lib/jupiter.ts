/**
 * Jupiter Metis Swap API (developers.jup.ag/docs/swap-api): GET /quote, then POST /swap-instructions.
 * We assemble the transaction ourselves so the buyer's own transaction pays our fee as two plain SOL
 * transfers (ours and the people's fund's): nothing to claim, no key on the server. The visitor's
 * wallet signs; /api/swap/execute sends it through our RPC. We never see or hold a private key.
 */
import {
  AddressLookupTableAccount,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { FEE_BPS, FEE_WALLET, FUND_WALLET, SOL_MINT, feeSplit } from "@/lib/fees";
import { rpc } from "@/lib/solana";

const BASE = () => (process.env.JUP_API_KEY ? "https://api.jup.ag/swap/v1" : "https://lite-api.jup.ag/swap/v1");
const headers = (): Record<string, string> =>
  process.env.JUP_API_KEY ? { "x-api-key": process.env.JUP_API_KEY } : {};
// Most a buy may move from the quoted price; Jupiter picks a tighter one per swap (dynamicSlippage).
const MAX_SLIPPAGE_BPS = 300;
const MAX_PRIORITY_LAMPORTS = 1_000_000;

export type Order = { transaction: string; inAmount: string; outAmount: string; feeBps: number };

type Ix = { programId: string; accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[]; data: string };
export type SwapParts = {
  computeBudgetInstructions?: Ix[];
  otherInstructions?: Ix[];
  setupInstructions?: Ix[];
  swapInstruction: Ix;
  cleanupInstruction?: Ix | null;
  addressLookupTableAddresses?: string[];
};

async function jup<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as T & { error?: string; errorMessage?: string };
  if (!res.ok) throw new Error(body.errorMessage || body.error || `Jupiter HTTP ${res.status}`);
  return body;
}

const ix = (i: Ix) =>
  new TransactionInstruction({
    programId: new PublicKey(i.programId),
    keys: i.accounts.map((a) => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })),
    data: Buffer.from(i.data, "base64"),
  });

/** Pure: Jupiter's swap instructions plus our two fee transfers, as one unsigned v0 transaction. */
export function assemble(o: {
  parts: SwapParts;
  taker: string;
  fee: { ours: number; fund: number };
  blockhash: string;
  tables: AddressLookupTableAccount[];
}): Uint8Array {
  const from = new PublicKey(o.taker);
  const fees = [
    { to: FEE_WALLET, lamports: o.fee.ours },
    { to: FUND_WALLET, lamports: o.fee.fund },
  ].filter((f) => f.to && f.lamports > 0);
  const p = o.parts;
  const instructions = [
    ...(p.computeBudgetInstructions ?? []),
    ...(p.otherInstructions ?? []),
    ...(p.setupInstructions ?? []),
    p.swapInstruction,
    ...(p.cleanupInstruction ? [p.cleanupInstruction] : []),
  ].map(ix);
  for (const f of fees) instructions.push(SystemProgram.transfer({ fromPubkey: from, toPubkey: new PublicKey(f.to), lamports: f.lamports }));
  const message = new TransactionMessage({ payerKey: from, recentBlockhash: o.blockhash, instructions }).compileToV0Message(o.tables);
  return new VersionedTransaction(message).serialize();
}

async function lookupTables(addresses: string[], fetcher: typeof fetch): Promise<AddressLookupTableAccount[]> {
  if (!addresses.length) return [];
  const r = await rpc<{ value: ({ data: [string, string] } | null)[] }>(
    "getMultipleAccounts",
    [addresses, { encoding: "base64" }],
    fetcher,
  );
  return r.value.flatMap((acc, i) =>
    acc
      ? [new AddressLookupTableAccount({ key: new PublicKey(addresses[i]!), state: AddressLookupTableAccount.deserialize(Buffer.from(acc.data[0], "base64")) })]
      : [],
  );
}

export async function order(o: { mint: string; lamports: number; taker: string }, fetcher: typeof fetch = fetch): Promise<Order> {
  const split = feeSplit(o.lamports);
  const q = new URLSearchParams({
    inputMint: SOL_MINT,
    outputMint: o.mint,
    amount: String(split.swap),
    slippageBps: String(MAX_SLIPPAGE_BPS),
    // Leaves room in the 1232-byte transaction for our two fee transfers.
    maxAccounts: "50",
  });
  const quote = await jup<{ inAmount?: string; outAmount?: string; errorMessage?: string }>(
    await fetcher(`${BASE()}/quote?${q}`, { headers: headers(), cache: "no-store" }),
  );
  if (!quote.outAmount) throw new Error(quote.errorMessage || "Jupiter found no route for this swap.");
  const parts = await jup<SwapParts>(
    await fetcher(`${BASE()}/swap-instructions`, {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({
        quoteResponse: quote,
        userPublicKey: o.taker,
        wrapAndUnwrapSol: true,
        dynamicComputeUnitLimit: true,
        dynamicSlippage: true,
        prioritizationFeeLamports: { priorityLevelWithMaxLamports: { maxLamports: MAX_PRIORITY_LAMPORTS, priorityLevel: "high" } },
      }),
      cache: "no-store",
    }),
  );
  if (!parts.swapInstruction) throw new Error("Jupiter found no route for this swap.");
  const [tables, latest] = await Promise.all([
    lookupTables(parts.addressLookupTableAddresses ?? [], fetcher),
    rpc<{ value: { blockhash: string } }>("getLatestBlockhash", [{ commitment: "confirmed" }], fetcher),
  ]);
  const tx = assemble({ parts, taker: o.taker, fee: split, blockhash: latest.value.blockhash, tables });
  return {
    transaction: Buffer.from(tx).toString("base64"),
    inAmount: String(o.lamports),
    outAmount: String(quote.outAmount),
    feeBps: FEE_BPS,
  };
}

/** True when a signed transaction pays our fee wallets, so /execute only relays our own swaps. */
export function paysOurFees(signed: Uint8Array): boolean {
  const keys = VersionedTransaction.deserialize(signed).message.staticAccountKeys.map((k) => k.toBase58());
  return [FEE_WALLET, FUND_WALLET].filter(Boolean).every((w) => keys.includes(w));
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
