/**
 * Wallet check: read-only token balances for one address. Nothing is stored or logged.
 * Uses Helius when HELIUS_API_KEY is set, else SOLANA_RPC_URL, else the public mainnet RPC.
 */

const TOKEN_PROGRAMS = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isSolanaAddress(s: string): boolean {
  return BASE58.test(s);
}

export function rpcUrl(): string {
  if (process.env.HELIUS_API_KEY) return `https://mainnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY}`;
  return process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
}

export type Balance = { mint: string; amount: number };

type ParsedAccount = {
  account: { data: { parsed: { info: { mint: string; tokenAmount: { uiAmountString?: string } } } } };
};

/** Pure parser, tested offline: sums non-zero balances per mint across token accounts. */
export function parseBalances(results: { value?: ParsedAccount[] }[]): Balance[] {
  const totals = new Map<string, number>();
  for (const r of results) {
    for (const a of r.value ?? []) {
      const info = a.account.data.parsed.info;
      const amt = Number(info.tokenAmount.uiAmountString ?? 0);
      if (amt > 0) totals.set(info.mint, (totals.get(info.mint) ?? 0) + amt);
    }
  }
  return [...totals.entries()].map(([mint, amount]) => ({ mint, amount }));
}

export async function tokenBalances(owner: string, fetcher: typeof fetch = fetch): Promise<Balance[]> {
  if (!isSolanaAddress(owner)) throw new Error("Not a Solana address");
  const results = await Promise.all(
    TOKEN_PROGRAMS.map(async (programId) => {
      const res = await fetcher(rpcUrl(), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getTokenAccountsByOwner",
          params: [owner, { programId }, { encoding: "jsonParsed" }],
        }),
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
      const body = (await res.json()) as { result?: { value?: ParsedAccount[] }; error?: { message?: string } };
      if (body.error) throw new Error(`RPC error: ${body.error.message ?? "unknown"}`);
      return body.result ?? {};
    }),
  );
  return parseBalances(results);
}

export async function rpc<T>(method: string, params: unknown[], fetcher: typeof fetch = fetch): Promise<T> {
  const res = await fetcher(rpcUrl(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
  const body = (await res.json()) as { result?: T; error?: { message?: string } };
  if (body.error || body.result === undefined) throw new Error(`RPC error: ${body.error?.message ?? "no result"}`);
  return body.result;
}

/** Native SOL balance, in SOL. */
export async function solBalance(owner: string, fetcher: typeof fetch = fetch): Promise<number> {
  if (!isSolanaAddress(owner)) throw new Error("Not a Solana address");
  const r = await rpc<{ value: number }>("getBalance", [owner], fetcher);
  return r.value / 1e9;
}

/** A token's decimals, from its mint. */
export async function tokenDecimals(mint: string, fetcher: typeof fetch = fetch): Promise<number> {
  const r = await rpc<{ value: { decimals: number } }>("getTokenSupply", [mint], fetcher);
  return r.value.decimals;
}
