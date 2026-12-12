"use client";

import { useCallback, useEffect, useState } from "react";
import { base58Encode, fromBase64, toBase64 } from "@/lib/bytes";
import { WalletPicker } from "./WalletButton";
import { SESSION_EVENT, signAndSend, signIn, signTransaction, useWallet, walletError, type Wallet } from "./wallet";

type Status = { wallet: string | null; until: string | null; price: number; days: number; periods: number; renewals: number };
type Phase = "idle" | "signin" | "building" | "signing" | "checking" | "done" | "cancelled" | "failed";

async function call<T>(res: Promise<Response>): Promise<T> {
  const r = await res;
  const body = (await r.json().catch(() => ({}))) as T & { error?: string; signature?: string };
  if (!r.ok) throw Object.assign(new Error(body.error || `Request failed (${r.status})`), { signature: body.signature });
  return body;
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });

/** Sign in, subscribe (pay the first week and approve weekly renewals), see how long it lasts, and cancel renewing. */
export function SubscribePanel() {
  const { session, account, ready } = useWallet();
  const [status, setStatus] = useState<Status | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null); // a sent payment we couldn't confirm yet

  const load = useCallback(() => {
    call<Status>(fetch("/api/subscribe", { cache: "no-store" }))
      .then(setStatus)
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(() => {
    load();
    window.addEventListener(SESSION_EVENT, load);
    return () => window.removeEventListener(SESSION_EVENT, load);
  }, [load]);

  async function check(body: { signature: string } | { signedTransaction: string }) {
    setPhase("checking");
    try {
      const r = await call<{ until: string | null }>(
        fetch("/api/subscribe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      );
      setPending(null);
      setStatus((s) => (s ? { ...s, until: r.until } : s));
      setPhase("done");
    } catch (e) {
      setPending((e as { signature?: string }).signature ?? ("signature" in body ? body.signature : null));
      setError(walletError(e));
      setPhase("failed");
    }
  }

  async function pay() {
    setError(null);
    try {
      setPhase("building");
      const o = await call<{ transaction: string }>(fetch("/api/subscribe?order=1", { cache: "no-store" }));
      setPhase("signing");
      const tx = fromBase64(o.transaction);
      // Wallets that can send it themselves do (Phantom asks for this); we then only check it landed.
      const sent = await signAndSend(tx);
      await check(sent ? { signature: base58Encode(sent) } : { signedTransaction: toBase64(await signTransaction(tx)) });
    } catch (e) {
      setError(walletError(e));
      setPhase("failed");
    }
  }

  async function cancel() {
    setError(null);
    try {
      setPhase("building");
      const o = await call<{ transaction: string }>(fetch("/api/subscribe?cancel=1", { cache: "no-store" }));
      setPhase("signing");
      const tx = fromBase64(o.transaction);
      if (!(await signAndSend(tx))) {
        const body = JSON.stringify({ cancel: true, signedTransaction: toBase64(await signTransaction(tx)) });
        await call(fetch("/api/subscribe", { method: "POST", headers: { "content-type": "application/json" }, body }));
      }
      setStatus((s) => (s ? { ...s, renewals: 0 } : s));
      setPhase("cancelled");
    } catch (e) {
      setError(walletError(e));
      setPhase("failed");
    }
  }

  async function pick(w: Wallet) {
    setError(null);
    try {
      await signIn(w);
      setPhase("idle");
    } catch (e) {
      setError(walletError(e));
      setPhase("failed");
    }
  }

  if (!status || !ready) return <p className="text-sm text-muted">Loading…</p>;
  const busy = phase === "building" || phase === "signing" || phase === "checking";
  const label = { building: "Preparing…", signing: "Sign in your wallet…", checking: "Checking the payment on-chain…" }[phase as string];
  const total = (status.price * status.periods).toFixed(2);
  // The session can be a wallet the browser hasn't reconnected yet; paying needs it connected.
  const connected = account?.address === session;

  return (
    <div className="space-y-3" aria-live="polite">
      {status.until && (
        <p>
          ✓ Unlimited questions until <strong>{day(status.until)}</strong>.{" "}
          {status.renewals > 0
            ? `Renews then for ${status.price} USDC (${status.renewals} weekly renewals approved).`
            : "Not set to renew: it ends then."}
          {phase === "done" && " Thanks for subscribing."}
        </p>
      )}
      {phase === "cancelled" && <p>✓ Cancelled. You keep unlimited questions until the time you&apos;ve paid for runs out.</p>}
      {!session || !connected ? (
        <div className="space-y-2">
          <p className="text-sm">
            {session ? "Reconnect the wallet you signed in with to pay." : "Sign in with the Solana wallet you'll pay from."} It signs a
            message only; nothing is sent until you press Subscribe.
          </p>
          <WalletPicker onPick={pick} busy={busy} />
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {!(status.until && status.renewals > 0) && (
              <button type="button" className="btn" onClick={() => void pay()} disabled={busy} aria-busy={busy}>
                {label ?? `Subscribe: ${status.price} USDC a week`}
              </button>
            )}
            {status.renewals > 0 && (
              <button type="button" className="btn-ghost" onClick={() => void cancel()} disabled={busy} aria-busy={busy}>
                {busy ? "Working…" : "Cancel renewing"}
              </button>
            )}
          </div>
          {!(status.until && status.renewals > 0) && (
            <p className="text-xs text-muted">
              Your wallet pays {status.price} USDC now and lets UpNComing take {status.price} USDC each week after, for up to{" "}
              {status.periods} weeks ({total} USDC at most). Cancel any time here; it also stops if you revoke the approval in your
              wallet or don&apos;t have the USDC.
            </p>
          )}
        </div>
      )}
      {phase === "failed" && error && (
        <p role="alert" className="text-sm text-red">
          ✕ {error}
        </p>
      )}
      {pending && phase !== "checking" && (
        <p className="text-sm">
          <button type="button" className="btn-ghost" onClick={() => void check({ signature: pending })}>
            Check again
          </button>{" "}
          <a href={`https://solscan.io/tx/${pending}`} target="_blank" rel="noopener noreferrer nofollow">
            See it on Solscan
          </a>
        </p>
      )}
    </div>
  );
}
