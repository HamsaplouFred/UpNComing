/**
 * Alerts for a signed-in wallet's watchlist, as a private Atom feed any feed reader can poll: a
 * value that changed on a watched project, or a new research brief. The link carries a sealed key
 * (lib/auth.ts), so it works without cookies and reveals nothing about the wallet by itself.
 */
import { seal, unseal } from "./auth";
import { param, query, ts } from "./db";

export const FEED_DAYS = 30;
const FEED_SECONDS = 5 * 365 * 86400;

// shortcut: a feed key can't be revoked before it expires (5 years); add a per-wallet key version if people need to reset it.
export async function feedUrl(wallet: string, request: Request): Promise<string> {
  const base = process.env.SITE_URL || new URL(request.url).origin;
  return `${base}/api/watchlist/feed?key=${encodeURIComponent(await seal({ wallet, use: "feed" }, FEED_SECONDS))}`;
}

export async function walletForFeedKey(key: string | null): Promise<string | null> {
  const p = await unseal<{ wallet?: string; use?: string }>(key ?? undefined);
  return p?.use === "feed" && typeof p.wallet === "string" ? p.wallet : null;
}

export type FeedEntry = { id: string; title: string; link: string; updated: string; summary: string };

export async function feedEntries(slugs: string[], siteUrl: string, now = new Date()): Promise<FeedEntry[]> {
  if (slugs.length === 0) return [];
  const marks = slugs.map(() => "?").join(", ");
  const since = param(new Date(now.getTime() - FEED_DAYS * 86_400_000));
  const [changes, briefs] = await Promise.all([
    query<{ id: number; slug: string; name: string; key: string; category: string; kind: string; source_url: string; fetched_at: unknown; prior: unknown }>(
      `SELECT e.id, p.slug, p.name, e.key, e.category, e.kind, e.source_url, e.fetched_at,
         (SELECT COUNT(*) FROM evidence e2 WHERE e2.project_id = e.project_id AND e2.key = e.key AND e2.fetched_at < e.fetched_at) AS prior
       FROM evidence e JOIN projects p ON p.id = e.project_id
       WHERE p.slug IN (${marks}) AND p.status = 'active' AND e.fetched_at > ?
       ORDER BY e.fetched_at DESC, e.id DESC LIMIT 300`,
      [...slugs, since],
    ),
    query<{ slug: string; name: string; at: unknown }>(
      `SELECT p.slug, p.name, MAX(s.created_at) AS at FROM summaries s JOIN projects p ON p.id = s.project_id
       WHERE p.slug IN (${marks}) AND p.status = 'active' AND s.created_at > ? GROUP BY p.slug, p.name`,
      [...slugs, since],
    ),
  ]);
  return buildEntries(changes, briefs, siteUrl);
}

/** Pure part, tested: only values that changed (not first sightings), plus new briefs, newest first. */
export function buildEntries(
  changes: { id: number; slug: string; name: string; key: string; category: string; kind: string; source_url: string; fetched_at: unknown; prior: unknown }[],
  briefs: { slug: string; name: string; at: unknown }[],
  siteUrl: string,
): FeedEntry[] {
  const host = new URL(siteUrl).hostname;
  const out: FeedEntry[] = [
    ...changes
      .filter((c) => Number(c.prior) > 0)
      .map((c) => ({
        id: `tag:${host},2026:ev-${c.id}`,
        title: `${c.name}: ${c.category} ${c.kind} changed (${c.key})`,
        link: `${siteUrl}/p/${c.slug}#ev-${c.id}`,
        updated: ts(c.fetched_at) ?? new Date(0).toISOString(),
        summary: `A ${c.kind} on ${c.name} has a new value. Source: ${c.source_url}`,
      })),
    ...briefs.map((b) => {
      const updated = ts(b.at) ?? new Date(0).toISOString();
      return {
        id: `tag:${host},2026:brief-${b.slug}-${updated}`,
        title: `${b.name}: new research brief`,
        link: `${siteUrl}/p/${b.slug}#brief`,
        updated,
        summary: `The AI research brief for ${b.name} was rewritten because its evidence changed.`,
      };
    }),
  ];
  return out.sort((a, b) => b.updated.localeCompare(a.updated));
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function atom(entries: FeedEntry[], selfUrl: string, siteUrl: string, now = new Date()): string {
  const updated = entries[0]?.updated ?? now.toISOString();
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    "<title>UpNComing: changes on your watchlist</title>",
    `<id>${esc(selfUrl.split("?")[0]!)}</id>`,
    `<link rel="alternate" href="${esc(`${siteUrl}/watchlist`)}"/>`,
    `<updated>${updated}</updated>`,
    "<author><name>UpNComing</name></author>",
    ...entries.map((e) =>
      [
        "<entry>",
        `<id>${esc(e.id)}</id>`,
        `<title>${esc(e.title)}</title>`,
        `<link href="${esc(e.link)}"/>`,
        `<updated>${e.updated}</updated>`,
        `<summary>${esc(e.summary)}</summary>`,
        "</entry>",
      ].join(""),
    ),
    "</feed>",
  ].join("\n");
}
