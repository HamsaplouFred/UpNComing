"use client";

import Link from "next/link";
import { useState } from "react";
import { shortAddress } from "@/lib/format";
import { signIn, signOut, useWallet, walletError, type Wallet } from "./wallet";

/** The wallets this browser has, as buttons. Used by sign-in and by the Buy panel. */
export function WalletPicker({ onPick, busy }: { onPick: (w: Wallet) => void; busy?: boolean }) {
  const { wallets } = useWallet();
  if (wallets.length === 0) {
    return (
      <p className="text-sm text-muted">
        No Solana wallet found in this browser. Install a Solana wallet extension, or open this page in your wallet app&apos;s
        browser, then reload.
      </p>
    );
  }
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Wallets in this browser">
      {wallets.map((w) => (
        <li key={w.name}>
          <button type="button" className="btn-ghost" onClick={() => onPick(w)} disabled={busy}>
            {/* eslint-disable-next-line @next/next/no-img-element -- wallet icons are data URIs from the wallet itself */}
            <img src={w.icon} alt="" width={20} height={20} />
            <span>{w.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Header control: "Sign in" with a wallet, or the signed-in wallet with a link to its holdings. */
export function WalletButton() {
  const { session, ready } = useWallet();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Hold the button's place until the wallet state loads, so the nav doesn't slide on first paint.
  if (!ready)
    return (
      <div className="ml-auto text-sm" aria-hidden>
        <span className="nav-link invisible">Sign in</span>
      </div>
    );
  if (session) {
    return (
      <div className="ml-auto flex items-center gap-2 text-sm">
        <Link href="/me" className="nav-link">
          My holdings <span className="font-mono">{shortAddress(session)}</span>
        </Link>
        <Link href="/subscription" className="nav-link">
          Subscription
        </Link>
        <button type="button" className="nav-link" onClick={() => signOut()}>
          Sign out
        </button>
      </div>
    );
  }

  async function pick(w: Wallet) {
    setBusy(true);
    setError(null);
    try {
      await signIn(w);
      setOpen(false);
    } catch (e) {
      setError(walletError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative ml-auto text-sm">
      <button type="button" className="nav-link" aria-expanded={open} aria-controls="wallet-signin" onClick={() => setOpen(!open)}>
        Sign in
      </button>
      {open && (
        <div id="wallet-signin" className="panel absolute right-0 z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] space-y-3">
          <p>Sign in by signing a message with your Solana wallet. It sends no transaction and costs nothing.</p>
          <WalletPicker onPick={pick} busy={busy} />
          {busy && <p className="text-muted">Check your wallet…</p>}
          {error && (
            <p role="alert" className="text-red">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
