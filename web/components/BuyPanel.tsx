"use client";

import Link from "next/link";
import { useState } from "react";
import { fromBase64, toBase64 } from "@/lib/bytes";
import { FEE_BPS, FEE_OWNER, FUND_SHARE, MAX_SOL, MIN_SOL, SOL_MINT } from "@/lib/fees";
import { WalletPicker } from "./WalletButton";
import { connect, signAndSend, signTransaction, useWallet, walletError, type Wallet } from "./wallet";

// The one "buy" on the site (CLAUDE.md): identical on every project with a pool, never ranked or worded as advice.
// Our server asks Jupiter for the swap with our fee inside it; the visitor's own wallet signs and sends it.

const jupiterUrl = (mint: string) => `https://jup.ag/swap?sell=${SOL_MINT}&buy=${mint}`;
const amountFmt = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 6 });

type Phase = "idle" | "wallet" | "quoting" | "signing" | "sending" | "done" | "failed";
type Result = { signature: string | null; received: string | null };
type OrderReply = { transaction: string; outAmount: string; outDecimals: number; error?: string };

async function call<T>(res: Promise<Response>): Promise<T> {
  const r = await res;
  const body = (await r.json().catch(() => ({}))) as T & { error?: string | null };
  if (!r.ok) throw new Error(body.error || `Request failed (${r.status})`);
  return body;
}

export function BuyPanel({ mint, ticker }: { mint: string; ticker: string | null }) {
  const { account } = useWallet();
  const [sol, setSol] = useState("0.1");
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const symbol = ticker ? `$${ticker}` : "token";
  const busy = phase === "quoting" || phase === "signing" || phase === "sending";

  async function swap(taker: string) {
    const lamports = Math.round(Number(sol) * 1e9);
    if (!(lamports >= MIN_SOL * 1e9 && lamports <= MAX_SOL * 1e9)) {
      setError(`Enter between ${MIN_SOL} and ${MAX_SOL} SOL.`);
      setPhase("failed");
      return;
    }
    setError(null);
    setResult(null);
    try {
      setPhase("quoting");
      const q = new URLSearchParams({ mint, taker, lamports: String(lamports) });
      const o = await call<OrderReply>(fetch(`/api/swap/order?${q}`));
      setPhase("signing");
      const tx = fromBase64(o.transaction);
      // Wallets that can send it themselves do (Phantom asks for this); we then only wait for it.
      const sent = await signAndSend(tx);
      const body = sent ? { signature: toBase64(sent) } : { signedTransaction: toBase64(await signTransaction(tx)) };
      setPhase("sending");
      const r = await call<{ signature: string | null; outAmount: string | null }>(
        fetch("/api/swap/execute", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      );
      const raw = Number(r.outAmount ?? o.outAmount);
      setResult({ signature: r.signature, received: raw > 0 ? amountFmt.format(raw / 10 ** o.outDecimals) : null });
      setPhase("done");
    } catch (e) {
      setError(walletError(e));
      setPhase("failed");
    }
  }

  async function pick(w: Wallet) {
    try {
      const a = await connect(w);
      await swap(a.address);
    } catch (e) {
      setError(walletError(e));
      setPhase("failed");
    }
  }

  const label = { quoting: "Getting a price…", signing: "Sign in your wallet…", sending: "Sending…" }[phase as string];

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (account) swap(account.address);
        else setPhase("wallet");
      }}
    >
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted">You pay (SOL)</span>
          <input
            value={sol}
            onChange={(e) => setSol(e.target.value)}
            inputMode="decimal"
            autoComplete="off"
            className="field w-32 font-mono text-sm"
            aria-describedby="buy-status"
          />
        </label>
        <button type="submit" className="btn" disabled={busy} aria-busy={busy}>
          <span>{label ?? `Buy ${symbol}`}</span>
        </button>
      </div>
      {phase === "wallet" && !account && (
        <div className="space-y-2">
          <p className="text-sm">Pick the wallet to pay from. It signs the swap; we never hold your funds or keys.</p>
          <WalletPicker onPick={pick} />
        </div>
      )}
      <div id="buy-status" aria-live="polite" className="text-sm">
        {phase === "done" && result && (
          <p>
            ✓ Swap landed{result.received ? `: you received about ${result.received} ${symbol}` : ""}.{" "}
            {result.signature && (
              <a href={`https://solscan.io/tx/${result.signature}`} target="_blank" rel="noopener noreferrer nofollow">
                See it on Solscan
              </a>
            )}
          </p>
        )}
        {phase === "failed" && error && (
          <p role="alert" className="text-red">
            ✕ {error}{" "}
            <a href={jupiterUrl(mint)} target="_blank" rel="noopener noreferrer nofollow">
              Open it on Jupiter instead
            </a>
          </p>
        )}
      </div>
    </form>
  );
}

export function BuyNote({ name }: { name: string }) {
  return (
    <p className="mt-2 text-xs text-muted">
      UpNComing is independent: {name} isn&apos;t affiliated with this site and gets no share of this swap or its fee.{" "}
      Swaps run through Jupiter from your own wallet; UpNComing never holds your funds or keys.
      {FEE_OWNER && FEE_BPS > 0 && (
        <>
          {" "}
          We charge {FEE_BPS / 100}% of the SOL you pay, taken by Jupiter inside the swap, and {FUND_SHARE * 100}% of it is paid automatically every few minutes to
          the <Link href="/fund">people&apos;s fund</Link>, paid back to buyers who hold.
        </>
      )}{" "}
      Not advice.
    </p>
  );
}
