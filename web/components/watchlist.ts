"use client";

import { useCallback, useEffect, useState } from "react";
import { SESSION_EVENT } from "./wallet";

const KEY = "receipts:watchlist";
const EVENT = "receipts:watchlist-changed";
const MERGED = "receipts:watchlist-merged:"; // + wallet: this browser's list has joined that account

export type Account = { wallet: string | null; feedUrl: string | null };

/** Read the browser-only watchlist. Storage can be unavailable (private mode): never throws. */
export function readWatchlist(): string[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function writeWatchlist(slugs: string[]): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(slugs));
  } catch {
    /* storage unavailable: the watchlist just won't persist */
  }
  window.dispatchEvent(new Event(EVENT));
}

function flag(name: string, set?: boolean): boolean {
  try {
    if (set) window.localStorage.setItem(name, "1");
    return window.localStorage.getItem(name) === "1";
  } catch {
    return false;
  }
}

const send = (method: "POST" | "PUT", body: unknown) =>
  fetch("/api/watchlist", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/**
 * Signed in with a wallet: the account's list is the truth. The first time a browser meets that
 * account, its own list is added to it (once, so an unwatch on another device isn't undone later).
 * Signed out: the list lives in this browser only. One sync per page load, shared by every button.
 */
let syncing: Promise<Account> | null = null;
function syncAccount(): Promise<Account> {
  syncing ??= (async () => {
    try {
      const res = await fetch("/api/watchlist", { cache: "no-store" });
      if (!res.ok) return { wallet: null, feedUrl: null };
      const data = (await res.json()) as { wallet: string | null; slugs: string[]; feedUrl: string | null };
      if (!data.wallet) return { wallet: null, feedUrl: null };
      let slugs = data.slugs;
      if (!flag(MERGED + data.wallet)) {
        const local = readWatchlist();
        if (local.some((s) => !slugs.includes(s))) {
          const merged = await send("PUT", { slugs: local });
          if (merged.ok) slugs = ((await merged.json()) as { slugs: string[] }).slugs;
        }
        flag(MERGED + data.wallet, true);
      }
      writeWatchlist(slugs);
      return { wallet: data.wallet, feedUrl: data.feedUrl };
    } catch {
      return { wallet: null, feedUrl: null }; // offline or no database: the browser list still works
    }
  })();
  return syncing;
}

if (typeof window !== "undefined") {
  window.addEventListener(SESSION_EVENT, () => {
    syncing = null; // signed in or out: read the account again
    void syncAccount().then(() => window.dispatchEvent(new Event(EVENT)));
  });
}

export function useAccount(): Account | null {
  const [account, setAccount] = useState<Account | null>(null);
  useEffect(() => {
    let live = true;
    const read = () => void syncAccount().then((a) => live && setAccount(a));
    read();
    window.addEventListener(EVENT, read);
    return () => {
      live = false;
      window.removeEventListener(EVENT, read);
    };
  }, []);
  return account;
}

export function useWatchlist(): [string[], (slug: string) => void] {
  const [list, setList] = useState<string[]>([]);
  useEffect(() => {
    const sync = () => setList(readWatchlist());
    sync();
    void syncAccount();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const toggle = useCallback((slug: string) => {
    const cur = readWatchlist();
    const on = !cur.includes(slug);
    writeWatchlist(on ? [...cur, slug] : cur.filter((s) => s !== slug));
    void syncAccount().then((a) => {
      if (a.wallet) void send("POST", { slug, on }).catch(() => undefined);
    });
  }, []);
  return [list, toggle];
}
