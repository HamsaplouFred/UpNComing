/**
 * A signed-in wallet's research: the projects it watches and its notes per project. An account is
 * only a wallet address (lib/auth.ts); nothing else about the person is stored.
 */
import { execute, query, ts } from "./db";

export const SLUG = /^[a-z0-9][a-z0-9-]{0,127}$/;
export const NOTE_MAX = 5000;
export const WATCH_MAX = 200;

export function validSlug(v: unknown): string | null {
  return typeof v === "string" && SLUG.test(v) ? v : null;
}

export async function watchedSlugs(wallet: string): Promise<string[]> {
  const rows = await query<{ slug: string }>("SELECT slug FROM watchlist_items WHERE wallet = ? ORDER BY created_at, slug", [wallet]);
  return rows.map((r) => String(r.slug));
}

export async function setWatched(wallet: string, slug: string, on: boolean): Promise<void> {
  if (on) {
    await execute("INSERT INTO watchlist_items (wallet, slug, created_at) VALUES (?, ?, ?) ON CONFLICT (wallet, slug) DO NOTHING", [wallet, slug, new Date()]);
  } else {
    await execute("DELETE FROM watchlist_items WHERE wallet = ? AND slug = ?", [wallet, slug]);
  }
}

/** Add every slug not already watched (a browser list joining the account). Returns the new list. */
export async function mergeWatched(wallet: string, slugs: string[]): Promise<string[]> {
  const have = new Set(await watchedSlugs(wallet));
  const add = slugs.filter((s) => !have.has(s)).slice(0, Math.max(0, WATCH_MAX - have.size));
  for (const s of add) await setWatched(wallet, s, true);
  return [...have, ...add];
}

export async function getNote(wallet: string, slug: string): Promise<{ body: string; updatedAt: string | null } | null> {
  const rows = await query<{ body: string; updated_at: unknown }>("SELECT body, updated_at FROM research_notes WHERE wallet = ? AND slug = ?", [wallet, slug]);
  return rows[0] ? { body: String(rows[0].body), updatedAt: ts(rows[0].updated_at) } : null;
}

/** An empty note deletes the row. */
export async function saveNote(wallet: string, slug: string, body: string): Promise<void> {
  if (!body.trim()) {
    await execute("DELETE FROM research_notes WHERE wallet = ? AND slug = ?", [wallet, slug]);
    return;
  }
  await execute(
    "INSERT INTO research_notes (wallet, slug, body, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (wallet, slug) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at",
    [wallet, slug, body, new Date()],
  );
}
