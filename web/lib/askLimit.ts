/**
 * Limits on "Ask about this project", so nobody can run up the model bill. Each visitor gets FREE_PER_DAY
 * questions a day, reset at midnight UTC; subscribers (lib/subscription.ts) skip the limit. An asker is a salted hash of their IP address (or, for a subscriber, of their wallet); the
 * IP itself and the question text are never stored.
 */
import { execute, param, query } from "./db";

export const FREE_PER_DAY = Number(process.env.ASK_PER_DAY || 5);
// Subscribers' ids start with this, so their questions never count against an IP's free ones.
const SUBSCRIBER = "w:";

async function hash(text: string): Promise<string> {
  const salt = process.env.SESSION_SECRET || "local-dev-salt";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:ask:${text}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

export async function askerId(request: Request): Promise<string> {
  const ip = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  return hash(ip);
}

export const subscriberId = async (wallet: string): Promise<string> => SUBSCRIBER + (await hash(`wallet:${wallet}`));

async function countSince(since: Date, who: string): Promise<number> {
  const rows = await query<{ n: unknown }>("SELECT COUNT(*) AS n FROM ask_log WHERE at >= ? AND who = ?", [param(since), who]);
  return Number(rows[0]?.n ?? 0);
}

export type Allowance = { blocked: string | null; left: number };

/** Pure: midnight UTC at the start of `now`'s day, when everyone's free questions reset. */
export const startOfDayUtc = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

/** Whether a free visitor may ask now, and how many free questions they have left today (counting this one). */
export async function allowance(who: string, now = new Date()): Promise<Allowance> {
  const left = Math.max(0, FREE_PER_DAY - (await countSince(startOfDayUtc(now), who)));
  return { blocked: left === 0 ? `You've used your ${FREE_PER_DAY} free questions for today. They reset at midnight UTC.` : null, left };
}

// shortcut: the count and the log row are separate statements, so a burst of parallel requests can pass the limit by a few; use a counter row with an atomic update if that matters.
export async function logAsk(who: string, slug: string, ok: boolean): Promise<void> {
  await execute("INSERT INTO ask_log (who, slug, ok, at) VALUES (?, ?, ?, ?)", [who, slug, ok, new Date()]);
}
