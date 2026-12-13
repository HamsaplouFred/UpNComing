"use client";

import { useCallback, useEffect, useState } from "react";
import { date } from "@/lib/format";
import { SESSION_EVENT } from "./wallet";

type History = { wallet: string | null; price: number; renewals: number; usdc?: number; payments?: { signature: string; usdc: number; at: string }[] };

/** The signed-in wallet's USDC left for renewals and every payment it has made, each linked on-chain. */
export function SubscriptionHistory() {
  const [h, setH] = useState<History | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    fetch("/api/subscribe?history=1", { cache: "no-store" })
      .then(async (r) => {
        const body = (await r.json()) as History & { error?: string };
        if (!r.ok) throw new Error(body.error || `Request failed (${r.status})`);
        setH(body);
        setError(null);
      })
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(() => {
    load();
    window.addEventListener(SESSION_EVENT, load);
    return () => window.removeEventListener(SESSION_EVENT, load);
  }, [load]);

  if (error)
    return (
      <p role="alert" className="text-sm text-red">
        ✕ {error}
      </p>
    );
  if (!h) return <p className="text-sm text-muted">Loading…</p>;
  if (!h.wallet) return <p className="text-sm text-muted">Sign in to see your payments.</p>;

  const payments = h.payments ?? [];
  const usdc = h.usdc ?? 0;
  const affordable = Math.floor(usdc / h.price);
  return (
    <div className="space-y-4">
      {h.renewals > 0 && (
        <p className="text-sm">
          {affordable >= 1 ? "✓" : "✕"} Your wallet holds <strong>{usdc.toFixed(2)} USDC</strong>, enough for {Math.min(affordable, h.renewals)}{" "}
          of the {h.renewals} renewals you approved.
          {affordable < 1 && " Add USDC before your time runs out, or the next renewal won't go through."}
        </p>
      )}
      {payments.length === 0 ? (
        <p className="text-sm text-muted">No payments from this wallet yet.</p>
      ) : (
        <table className="w-full text-sm">
          <caption className="sr-only">Payments from this wallet, newest first</caption>
          <thead>
            <tr className="text-left text-muted">
              <th scope="col" className="py-2 font-normal">Date</th>
              <th scope="col" className="py-2 font-normal">Amount</th>
              <th scope="col" className="py-2 font-normal">Transaction</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {payments.map((p) => (
              <tr key={p.signature}>
                <td className="py-2">{date(p.at)}</td>
                <td className="py-2 font-mono">{p.usdc.toFixed(2)} USDC</td>
                <td className="py-2">
                  <a href={`https://solscan.io/tx/${p.signature}`} target="_blank" rel="noopener noreferrer nofollow">
                    See it on Solscan
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
