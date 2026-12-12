"use client";

import { useEffect, useRef, useState } from "react";
import { useAccount } from "./watchlist";

const MAX = 5000;
const localKey = (slug: string) => `receipts:note:${slug}`;

function readLocal(slug: string): string {
  try {
    return window.localStorage.getItem(localKey(slug)) ?? "";
  } catch {
    return "";
  }
}
function writeLocal(slug: string, body: string): void {
  try {
    if (body.trim()) window.localStorage.setItem(localKey(slug), body);
    else window.localStorage.removeItem(localKey(slug));
  } catch {
    /* storage unavailable */
  }
}

/** The reader's own notes on this project, and the due-diligence export that includes them.
 * Signed out: kept in this browser. Signed in with a wallet: saved to that account. */
export function ResearchNotes({ slug, name }: { slug: string; name: string }) {
  const account = useAccount();
  const wallet = account?.wallet ?? null;
  const [body, setBody] = useState("");
  const [status, setStatus] = useState<"loading" | "saved" | "saving" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loaded = useRef(false);

  useEffect(() => {
    if (account === null) return; // still finding out who is signed in
    let live = true;
    (async () => {
      let text = readLocal(slug);
      if (account.wallet) {
        try {
          const res = await fetch(`/api/notes?slug=${encodeURIComponent(slug)}`, { cache: "no-store" });
          const data = (await res.json()) as { body?: string | null };
          // A note written here before signing in moves to the account the first time.
          if (res.ok && data.body) text = data.body;
          else if (res.ok && text) await save(text, account.wallet);
        } catch {
          /* fall back to this browser's copy */
        }
      }
      if (!live) return;
      loaded.current = true;
      setBody(text);
      setStatus("saved");
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when the account or project changes
  }, [account, slug]);

  async function save(text: string, to: string | null) {
    writeLocal(slug, text);
    if (!to) {
      setStatus("saved");
      return;
    }
    const res = await fetch("/api/notes", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug, body: text }) });
    if (res.ok) {
      setStatus("saved");
      setError(null);
    } else {
      setStatus("error");
      setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Couldn't save your note.");
    }
  }

  function change(text: string) {
    setBody(text);
    setStatus("saving");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(text, wallet).catch(() => setStatus("error")), 700);
  }

  async function exportMemo() {
    try {
      const res = await fetch(`/p/${slug}/memo`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? `${slug}-due-diligence.md`;
      const memo = await res.text();
      const notes = body.trim() ? `\n## My notes\n\n${body.trim()}\n` : "";
      const url = URL.createObjectURL(new Blob([memo + notes], { type: "text/markdown" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError("Couldn't build the export. Try again.");
    }
  }

  const where = wallet ? `Saved to your wallet account` : "Kept in this browser only";
  return (
    <div className="space-y-3">
      <label htmlFor="notes-body" className="block text-sm text-muted">
        Your notes on {name}. They go into the export below.
      </label>
      <textarea
        id="notes-body"
        className="field notes-field"
        rows={5}
        maxLength={MAX}
        value={body}
        disabled={status === "loading"}
        onChange={(e) => change(e.target.value)}
        placeholder="What you checked yourself, questions for the team, what would change your mind…"
      />
      <p className="text-xs text-muted" aria-live="polite">
        {status === "loading" ? "Loading…" : status === "saving" ? "Saving…" : status === "error" ? <span className="text-red">✕ {error}</span> : `✓ ${where}.`}{" "}
        {!wallet && status !== "loading" && <>Sign in with a wallet (top right) to keep notes and your watchlist on every device.</>}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn" onClick={() => void exportMemo()}>
          Export due diligence (.md)
        </button>
        <span className="text-xs text-muted">The brief, flags, team, your notes and every cited source, in one file.</span>
      </div>
      {error && status !== "error" && <p className="text-sm text-red">✕ {error}</p>}
    </div>
  );
}
