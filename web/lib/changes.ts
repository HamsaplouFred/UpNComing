import { query, ts } from "./db";

export type ChangeRow = {
  id: number;
  slug: string;
  name: string;
  ticker: string | null;
  key: string;
  category: string;
  kind: string;
  sourceUrl: string;
  at: string | null;
  changed: boolean; // false = first time we recorded this fact
};

// shortcut: diffs evidence rows by (project, key); a real change engine (epic #2) stores events and alerts on them.
export async function recentChanges(limit = 150): Promise<ChangeRow[]> {
  const rows = await query<{
    id: number; slug: string; name: string; ticker: string | null; key: string; category: string; kind: string;
    source_url: string; fetched_at: unknown; prior: unknown;
  }>(
    `SELECT e.id, p.slug, p.name, p.ticker, e.key, e.category, e.kind, e.source_url, e.fetched_at,
       (SELECT COUNT(*) FROM evidence e2 WHERE e2.project_id = e.project_id AND e2.key = e.key AND e2.fetched_at < e.fetched_at) AS prior
     FROM evidence e JOIN projects p ON p.id = e.project_id AND p.status = 'active'
     ORDER BY e.fetched_at DESC, e.id DESC LIMIT ?`,
    [limit],
  );
  return rows.map((r) => ({
    id: Number(r.id), slug: r.slug, name: r.name, ticker: r.ticker ?? null, key: r.key, category: r.category, kind: r.kind,
    sourceUrl: r.source_url, at: ts(r.fetched_at), changed: Number(r.prior) > 0,
  }));
}

export type ChangeGroup = { slug: string; name: string; ticker: string | null; rows: ChangeRow[] };
export type ChangeDay = { day: string; groups: ChangeGroup[]; count: number };

/** One layer per day, newest first; inside it one group per project, in the order its newest fact arrived. */
export function groupChanges(rows: ChangeRow[]): ChangeDay[] {
  const days = new Map<string, Map<string, ChangeGroup>>();
  for (const r of rows) {
    const day = r.at ? r.at.slice(0, 10) : "unknown";
    const groups = days.get(day) ?? new Map<string, ChangeGroup>();
    const g = groups.get(r.slug) ?? { slug: r.slug, name: r.name, ticker: r.ticker, rows: [] };
    groups.set(r.slug, { ...g, rows: [...g.rows, r] });
    days.set(day, groups);
  }
  return [...days.entries()].map(([day, groups]) => ({
    day,
    groups: [...groups.values()],
    count: [...groups.values()].reduce((s, g) => s + g.rows.length, 0),
  }));
}
