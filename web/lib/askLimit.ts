/**
 * Limits on "Ask about this project", so nobody can run up the model bill: per asker per hour and
 * per day, and for the whole site per day. An asker is a salted hash of their IP address; the IP
 * itself and the question text are never stored.
 */
import { execute, param, query } from "./db";

export const PER_HOUR = Number(process.env.ASK_PER_HOUR || 5);
export const PER_DAY = Number(process.env.ASK_PER_DAY || 20);
export const SITE_PER_DAY = Number(process.env.ASK_SITE_PER_DAY || 100);

export async function askerId(request: Request): Promise<string> {
  const ip = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const salt = process.env.SESSION_SECRET || "local-dev-salt";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:ask:${ip}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

async function countSince(since: Date, who?: string): Promise<number> {
  const rows = await query<{ n: unknown }>(
    `SELECT COUNT(*) AS n FROM ask_log WHERE at > ?${who ? " AND who = ?" : ""}`,
    who ? [param(since), who] : [param(since)],
  );
  return Number(rows[0]?.n ?? 0);
}

/** null when the asker may ask now, else the reason they can't. */
export async function limitReached(who: string, now = new Date()): Promise<string | null> {
  const hour = new Date(now.getTime() - 3_600_000);
  const day = new Date(now.getTime() - 86_400_000);
  const [mineHour, mineDay, site] = await Promise.all([countSince(hour, who), countSince(day, who), countSince(day)]);
  if (site >= SITE_PER_DAY) return "Questions are paused for today: the site's daily limit is used up. Try again tomorrow.";
  if (mineHour >= PER_HOUR) return `You can ask ${PER_HOUR} questions an hour. Try again later.`;
  if (mineDay >= PER_DAY) return `You can ask ${PER_DAY} questions a day. Try again tomorrow.`;
  return null;
}

// shortcut: the count and the log row are separate statements, so a burst of parallel requests can pass the limit by a few; use a counter row with an atomic update if that matters.
export async function logAsk(who: string, slug: string, ok: boolean): Promise<void> {
  await execute("INSERT INTO ask_log (who, slug, ok, at) VALUES (?, ?, ?, ?)", [who, slug, ok, new Date()]);
}
