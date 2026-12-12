"use client";

/**
 * Solana wallets in the browser via the Wallet Standard (github.com/wallet-standard): wallets
 * announce themselves with window events, so no adapter package is needed. We only ever ask the
 * wallet to sign; keys never leave it.
 */
import { useSyncExternalStore } from "react";
import { toBase64 } from "@/lib/bytes";

type Account = { address: string; publicKey: Uint8Array; chains: readonly string[] };
type Features = {
  "standard:connect": { connect(input?: { silent?: boolean }): Promise<{ accounts: readonly Account[] }> };
  "standard:disconnect"?: { disconnect(): Promise<void> };
  "solana:signMessage": { signMessage(input: { account: Account; message: Uint8Array }): Promise<{ signature: Uint8Array }[]> };
  "solana:signTransaction": {
    signTransaction(input: { account: Account; transaction: Uint8Array; chain?: string }): Promise<{ signedTransaction: Uint8Array }[]>;
  };
  "solana:signAndSendTransaction"?: SignAndSend;
};
type SignAndSend = {
  signAndSendTransaction(input: { account: Account; transaction: Uint8Array; chain: string }): Promise<{ signature: Uint8Array }[]>;
};
export type Wallet = { name: string; icon: string; chains: readonly string[]; accounts: readonly Account[]; features: Partial<Features> };

const NEEDED = ["standard:connect", "solana:signMessage", "solana:signTransaction"] as const;
const REMEMBER = "unc_wallet";

type State = { wallets: Wallet[]; wallet: Wallet | null; account: Account | null; session: string | null; ready: boolean };
const SERVER: State = { wallets: [], wallet: null, account: null, session: null, ready: false };
let state: State = SERVER;
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};

const usable = (w: Wallet) => NEEDED.every((f) => f in w.features) && w.chains.some((c) => c.startsWith("solana:"));

let started = false;
function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  const register = (...ws: Wallet[]) => {
    const fresh = ws.filter((w) => usable(w) && !state.wallets.some((o) => o.name === w.name));
    if (fresh.length) set({ wallets: [...state.wallets, ...fresh] });
    // Quietly reconnect the wallet used last time (no popup if the site is already trusted).
    const last = localStorage.getItem(REMEMBER);
    const again = fresh.find((w) => w.name === last);
    if (again && !state.account) connect(again, true).catch(() => localStorage.removeItem(REMEMBER));
    return () => {};
  };
  const api = Object.freeze({ register });
  window.addEventListener("wallet-standard:register-wallet", (e) => (e as CustomEvent<(a: typeof api) => void>).detail(api));
  window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: api }));
  fetch("/api/auth/session")
    .then((r) => r.json() as Promise<{ wallet: string | null }>)
    .then((b) => set({ session: b.wallet, ready: true }))
    .catch(() => set({ ready: true }));
}

function subscribe(l: () => void) {
  start();
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useWallet(): State {
  return useSyncExternalStore(subscribe, () => state, () => SERVER);
}

export async function connect(wallet: Wallet, silent = false): Promise<Account> {
  const { accounts } = await wallet.features["standard:connect"]!.connect({ silent });
  const account = accounts.find((a) => a.chains.some((c) => c.startsWith("solana:"))) ?? accounts[0];
  if (!account) throw new Error("The wallet shared no account.");
  localStorage.setItem(REMEMBER, wallet.name);
  set({ wallet, account });
  return account;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}

/** Fired on window after sign-in and sign-out, so saved lists can re-sync. */
export const SESSION_EVENT = "unc:session-changed";

/** Connect, sign our one-time message, and start a session. */
export async function signIn(wallet: Wallet): Promise<string> {
  const account = await connect(wallet);
  const { message } = await postJson<{ message: string }>("/api/auth/challenge", { address: account.address });
  const [signed] = await wallet.features["solana:signMessage"]!.signMessage({ account, message: new TextEncoder().encode(message) });
  if (!signed) throw new Error("The wallet didn't sign.");
  const { wallet: address } = await postJson<{ wallet: string }>("/api/auth/session", { signature: toBase64(signed.signature) });
  set({ session: address });
  window.dispatchEvent(new Event(SESSION_EVENT));
  return address;
}

export async function signOut(): Promise<void> {
  await fetch("/api/auth/session", { method: "DELETE" });
  localStorage.removeItem(REMEMBER);
  await state.wallet?.features["standard:disconnect"]?.disconnect().catch(() => undefined);
  set({ session: null, wallet: null, account: null });
  window.dispatchEvent(new Event(SESSION_EVENT));
}

export async function signTransaction(transaction: Uint8Array): Promise<Uint8Array> {
  const { wallet, account } = state;
  if (!wallet || !account) throw new Error("Connect a wallet first.");
  const [out] = await wallet.features["solana:signTransaction"]!.signTransaction({ account, transaction, chain: "solana:mainnet" });
  if (!out) throw new Error("The wallet didn't sign.");
  return out.signedTransaction;
}

/** Let the wallet sign and send it itself, as Phantom asks dapps to (its safety check trusts this path
 * more). Returns the signature, or null when the wallet can only sign. */
export async function signAndSend(transaction: Uint8Array): Promise<Uint8Array | null> {
  const { wallet, account } = state;
  if (!wallet || !account) throw new Error("Connect a wallet first.");
  const send = wallet.features["solana:signAndSendTransaction"];
  if (!send) return null;
  const [out] = await send.signAndSendTransaction({ account, transaction, chain: "solana:mainnet" });
  if (!out) throw new Error("The wallet didn't send the swap.");
  return out.signature;
}

/** Wallet errors are often objects with a message; a user saying no is the common case. */
export function walletError(e: unknown): string {
  const msg = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String(e.message) : String(e);
  return /reject|denied|declined|cancel/i.test(msg) ? "You cancelled in your wallet." : msg || "Something went wrong.";
}
