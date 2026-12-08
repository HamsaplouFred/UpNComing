// The profit chart: what a wallet's tracked tokens, at today's amounts, were worth on each day we recorded a price.
import { num, query, ts } from "@/lib/db";

export type PricePoint = { mint: string; at: string; price: number };
export type BagPoint = { date: string; usd: number };
export type BagSeries = { points: BagPoint[]; priced: number; total: number };

/** Daily value of the bag. A day's price is that token's last one recorded that day. The series starts on the
 * first day every priced token has a price, so a token's first price never shows up as a jump in value. */
export function bagSeries(rows: PricePoint[], amounts: Map<string, number>): BagSeries {
  const byDay = new Map<string, Map<string, number>>();
  for (const r of [...rows].sort((a, b) => a.at.localeCompare(b.at))) {
    if (!amounts.has(r.mint) || !(r.price > 0)) continue;
    const day = r.at.slice(0, 10);
    byDay.set(day, new Map(byDay.get(day) ?? []).set(r.mint, r.price));
  }
  const pricedMints = new Set([...byDay.values()].flatMap((m) => [...m.keys()]));
  const days = [...byDay.keys()].sort();
  const last = new Map<string, number>();
  const points: BagPoint[] = [];
  for (const day of days) {
    for (const [m, p] of byDay.get(day)!) last.set(m, p);
    if (last.size < pricedMints.size) continue;
    const usd = [...last].reduce((t, [m, p]) => t + p * (amounts.get(m) ?? 0), 0);
    points.push({ date: day, usd: Math.round(usd * 100) / 100 });
  }
  return { points, priced: pricedMints.size, total: amounts.size };
}

/** Recorded prices for these mints over the last `days` days. */
export async function priceHistory(mints: string[], days = 90): Promise<PricePoint[]> {
  if (mints.length === 0) return [];
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const rows = await query<Record<string, unknown>>(
    `SELECT p.mint_address AS mint, s.ts AS at, s.price_usd AS price FROM token_snapshots s
     JOIN projects p ON p.id = s.project_id
     WHERE s.price_usd IS NOT NULL AND s.ts >= ? AND p.mint_address IN (${mints.map(() => "?").join(",")})`,
    [since, ...mints],
  );
  return rows.flatMap((r) => {
    const at = ts(r.at);
    const price = num(r.price);
    return at && price !== null ? [{ mint: String(r.mint), at, price }] : [];
  });
}
