/**
 * Data for the pages. Everything here reads what the Python collectors, flag rules and scorer
 * wrote; the web app never computes a score or flag of its own, it only picks the latest values
 * the same way collectors/flags/metrics.py does.
 */
import { type AnyBriefBody, normaliseBody } from "./brief";
import { bool, json, num, query, ts } from "./db";

import {
  CATEGORIES,
  type Category,
  type Coverage,
  type EvidenceItem,
  type FlagRow,
  type ProjectSummaryRow,
  type Sourced,
} from "./types";

export { CATEGORIES };
export type { Category, Coverage, EvidenceItem, FlagRow, ProjectSummaryRow, Sourced };

// ------------------------------------------------------------------ evidence helpers

export type EvidenceDb = {
  id: number;
  project_id: number;
  key: string;
  kind: string;
  category: string;
  value_json: unknown;
  source_url: string;
  fetched_at: unknown;
  last_checked_at: unknown;
  collector: string;
};

export function toItem(r: EvidenceDb): EvidenceItem {
  return {
    id: Number(r.id),
    key: r.key,
    kind: r.kind === "claim" ? "claim" : "check",
    category: r.category,
    value: json<Record<string, unknown>>(r.value_json, {}),
    sourceUrl: r.source_url,
    fetchedAt: ts(r.fetched_at),
    lastCheckedAt: ts(r.last_checked_at),
    collector: r.collector,
  };
}

/** Latest value per key (rows must be ordered by last_checked_at, id). */
export function latestByKey(items: EvidenceItem[]): Map<string, EvidenceItem> {
  const out = new Map<string, EvidenceItem>();
  for (const i of items) out.set(i.key, i);
  return out;
}

function newest(...items: (EvidenceItem | undefined)[]): EvidenceItem | undefined {
  return items
    .filter((i): i is EvidenceItem => i !== undefined)
    .sort((a, b) => (a.lastCheckedAt ?? "").localeCompare(b.lastCheckedAt ?? "") || a.id - b.id)
    .at(-1);
}

function prefix(latest: Map<string, EvidenceItem>, p: string): EvidenceItem[] {
  return [...latest.values()].filter((i) => i.key.startsWith(p));
}

export function liquidityOf(latest: Map<string, EvidenceItem>): { liq: Sourced<number | null>; noPool: boolean } {
  const item = newest(latest.get("market.dexscreener"), latest.get("market.liquidity_usd"));
  if (!item) return { liq: { value: null, sourceUrl: null, checkedAt: null }, noPool: false };
  if (item.key === "market.dexscreener") {
    const found = Boolean(item.value.pool_found);
    return {
      liq: { value: found ? num(item.value.liquidity_usd) : null, sourceUrl: item.sourceUrl, checkedAt: item.lastCheckedAt },
      noPool: !found,
    };
  }
  return {
    liq: { value: num(item.value.value), sourceUrl: item.sourceUrl, checkedAt: item.lastCheckedAt, note: "research pass" },
    noPool: false,
  };
}

export function runwayOf(latest: Map<string, EvidenceItem>): Sourced<number | null> & { companyReported: boolean } {
  const computed = latest.get("treasury.runway_computed");
  if (computed && num(computed.value.runway_months) !== null) {
    return {
      value: num(computed.value.runway_months),
      sourceUrl: computed.sourceUrl,
      checkedAt: computed.lastCheckedAt,
      companyReported: false,
      note: "computed from onchain balances",
    };
  }
  const claims = prefix(latest, "treasury.claim:").filter((i) => num(i.value.runway_months) !== null);
  const item = newest(...claims, latest.get("treasury.runway_months"));
  if (!item) return { value: null, sourceUrl: null, checkedAt: null, companyReported: false };
  const months = num(item.value.runway_months ?? item.value.value);
  return {
    value: months,
    sourceUrl: item.sourceUrl,
    checkedAt: item.lastCheckedAt,
    companyReported: item.kind === "claim",
    note: item.kind === "claim" ? "company-reported" : undefined,
  };
}

export function lastPushOf(latest: Map<string, EvidenceItem>): Sourced<string | null> {
  const repos = prefix(latest, "code.repo:").filter((r) => r.value.exists && typeof r.value.pushed_at === "string");
  if (!repos.length) return { value: null, sourceUrl: null, checkedAt: null };
  const top = repos.sort((a, b) => String(a.value.pushed_at).localeCompare(String(b.value.pushed_at))).at(-1)!;
  return { value: String(top.value.pushed_at), sourceUrl: top.sourceUrl, checkedAt: top.lastCheckedAt };
}

export function hasPublicCodeOf(latest: Map<string, EvidenceItem>): boolean {
  if (prefix(latest, "code.repo:").some((r) => r.value.exists && !r.value.fork)) return true;
  if (prefix(latest, "code.github_owner:").some((o) => Number(o.value.non_fork ?? 0) > 0)) return true;
  return Number(latest.get("code.summary")?.value.non_fork_repos ?? 0) > 0;
}

// ------------------------------------------------------------------ list (Discover)

type ProjectDb = {
  id: number;
  slug: string;
  name: string;
  ticker: string | null;
  category: string;
  launch_date: string | null;
  launchpad_name: string;
  launchpad_slug: string;
};

async function latestCoverage(): Promise<Map<number, Coverage>> {
  const rows = await query<{ project_id: number; computed_at: unknown; scores_json: unknown; total: number }>(
    "SELECT project_id, computed_at, scores_json, total FROM coverage_scores ORDER BY computed_at, project_id",
  );
  const out = new Map<number, Coverage>();
  for (const r of rows) {
    const s = json<Record<string, unknown>>(r.scores_json, {});
    if (s.version !== "v2") continue;
    out.set(Number(r.project_id), {
      scores: Object.fromEntries(CATEGORIES.map((c) => [c, s[c] == null ? null : Number(s[c])])) as Record<Category, number | null>,
      reasons: (s.reasons ?? {}) as Coverage["reasons"],
      evidenceIds: (s.evidence_ids ?? {}) as Coverage["evidenceIds"],
      total: Number(r.total),
      computedAt: ts(r.computed_at),
    });
  }
  return out;
}

function flagColor(c: string): FlagRow["color"] {
  if (c === "red" || c === "green" || c === "info") return c;
  throw new Error(`Unknown flag colour: ${c}`);
}

export async function allFlags(projectId?: number): Promise<Map<number, FlagRow[]>> {
  const rows = await query<{ project_id: number; rule_id: string; color: string; triggered: unknown; detail: string; evidence_ids: unknown }>(
    `SELECT project_id, rule_id, color, triggered, detail, evidence_ids FROM flags${projectId ? " WHERE project_id = ?" : ""} ORDER BY id`,
    projectId ? [projectId] : [],
  );
  const out = new Map<number, FlagRow[]>();
  for (const r of rows) {
    const list = out.get(Number(r.project_id)) ?? [];
    list.push({
      ruleId: r.rule_id,
      color: flagColor(r.color),
      triggered: bool(r.triggered),
      detail: r.detail ?? "",
      evidenceIds: json<number[]>(r.evidence_ids, []),
    });
    out.set(Number(r.project_id), list);
  }
  return out;
}

export async function listProjects(): Promise<ProjectSummaryRow[]> {
  const [projects, evidence, coverage, flags, raising, raiseDateRows] = await Promise.all([
    query<ProjectDb>(
      `SELECT p.id, p.slug, p.name, p.ticker, p.category, CAST(p.launch_date AS TEXT) AS launch_date,
              l.name AS launchpad_name, l.slug AS launchpad_slug
       FROM projects p JOIN launchpads l ON l.id = p.launchpad_id
       WHERE p.status = 'active'`,
    ),
    query<EvidenceDb>("SELECT * FROM evidence ORDER BY last_checked_at, id"),
    latestCoverage(),
    allFlags(),
    query<{ project_id: number }>("SELECT DISTINCT project_id FROM raises WHERE status IN ('live', 'upcoming')"),
    query<{ project_id: number; d: unknown }>("SELECT project_id, MAX(COALESCE(ends_at, starts_at)) AS d FROM raises GROUP BY project_id"),
  ]);
  const raiseDates = new Map(raiseDateRows.map((r) => [Number(r.project_id), r.d ? ts(r.d) : null]));
  const byProject = new Map<number, EvidenceItem[]>();
  for (const r of evidence) {
    const list = byProject.get(Number(r.project_id)) ?? [];
    list.push(toItem(r));
    byProject.set(Number(r.project_id), list);
  }
  const raisingIds = new Set(raising.map((r) => Number(r.project_id)));

  return projects.map((p) => {
    const items = byProject.get(Number(p.id)) ?? [];
    const latest = latestByKey(items);
    const f = flags.get(Number(p.id)) ?? [];
    const { liq, noPool } = liquidityOf(latest);
    return {
      id: Number(p.id),
      slug: p.slug,
      name: p.name,
      ticker: p.ticker,
      launchpad: p.launchpad_name,
      launchpadSlug: p.launchpad_slug,
      category: p.category,
      launchDate: ts(p.launch_date),
      coverage: coverage.get(Number(p.id)) ?? null,
      red: f.filter((x) => x.color === "red" && x.triggered === true).length,
      green: f.filter((x) => x.color === "green" && x.triggered === true).length,
      unknown: f.filter((x) => x.color !== "info" && x.triggered === null).length,
      liquidity: liq,
      noPool,
      runway: runwayOf(latest),
      lastPush: lastPushOf(latest),
      hasPublicCode: hasPublicCodeOf(latest),
      raiseDate: raiseDates.get(Number(p.id)) ?? ts(p.launch_date),
      raisingNow: raisingIds.has(Number(p.id)),
      lastChecked: items.map((i) => i.lastCheckedAt ?? "").sort().at(-1) || null,
    };
  });
}

/** Ranking: higher total, then more traction, then fewer red flags, then more liquidity. */
export function rank<T extends { raiseDate: string | null; name: string }>(rows: T[]): T[] {
  // Newest raise first; projects with no known date go last, then by name.
  return [...rows].sort(
    (a, b) =>
      (a.raiseDate === null ? 1 : 0) - (b.raiseDate === null ? 1 : 0) ||
      (b.raiseDate ?? "").localeCompare(a.raiseDate ?? "") ||
      a.name.localeCompare(b.name),
  );
}

/** Every active project in Discover's order (newest raise first), from two small queries instead of listProjects'
 * full evidence read, so each project page can say where it sits in the tunnel. */
export async function listDepths(): Promise<{ slug: string; name: string; raiseDate: string | null }[]> {
  const [projects, raiseDateRows] = await Promise.all([
    query<{ id: number; slug: string; name: string; launch_date: unknown }>(
      "SELECT id, slug, name, CAST(launch_date AS TEXT) AS launch_date FROM projects WHERE status = 'active'",
    ),
    query<{ project_id: number; d: unknown }>("SELECT project_id, MAX(COALESCE(ends_at, starts_at)) AS d FROM raises GROUP BY project_id"),
  ]);
  const raiseDates = new Map(raiseDateRows.map((r) => [Number(r.project_id), r.d ? ts(r.d) : null]));
  return rank(projects.map((p) => ({ slug: p.slug, name: p.name, raiseDate: raiseDates.get(Number(p.id)) ?? ts(p.launch_date) })));
}

// ------------------------------------------------------------------ raises calendar

export type RaiseRow = {
  slug: string;
  name: string;
  ticker: string | null;
  launchpad: string;
  status: "upcoming" | "live" | "closed" | "failed";
  capUsd: number | null;
  committedUsd: number | null;
  raisedUsd: number | null;
  oversubscriptionX: number | null;
  startsAt: string | null;
  endsAt: string | null;
  sourceUrl: string;
  fetchedAt: string | null;
};

export async function listRaises(): Promise<RaiseRow[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT r.*, p.slug, p.name, p.ticker, l.name AS launchpad_name
     FROM raises r JOIN projects p ON p.id = r.project_id JOIN launchpads l ON l.id = r.launchpad_id
     ORDER BY r.ends_at DESC, r.fetched_at DESC`,
  );
  return rows.map((r) => ({
    slug: String(r.slug),
    name: String(r.name),
    ticker: (r.ticker as string) ?? null,
    launchpad: String(r.launchpad_name),
    status: String(r.status) as RaiseRow["status"],
    capUsd: num(r.cap_usd),
    committedUsd: num(r.committed_usd),
    raisedUsd: num(r.raised_usd),
    oversubscriptionX: num(r.oversubscription_x),
    startsAt: ts(r.starts_at),
    endsAt: ts(r.ends_at),
    sourceUrl: String(r.source_url),
    fetchedAt: ts(r.fetched_at),
  }));
}

// ------------------------------------------------------------------ project page

export type Person = { id: number; name: string; anonymous: boolean | null; role: string; sourceUrl: string; xHandle: string | null; github: string | null; linkedin: string | null };
export type Repo = { owner: string; name: string; url: string; isPrimary: boolean };
export type WeekActivity = { weekStart: string; commits: number; repo: string };
export type Snapshot = Record<string, unknown> & { ts: string | null };
export type Proposal = { externalId: string; title: string; outcome: string | null; decidedAt: string | null; sourceUrl: string };
export type Summary = { body: AnyBriefBody; model: string; createdAt: string | null };

export type ProjectDetail = {
  id: number;
  slug: string;
  name: string;
  ticker: string | null;
  category: string;
  launchDate: string | null;
  mint: string | null;
  websiteUrl: string | null;
  appUrl: string | null;
  docsUrl: string | null;
  xHandle: string | null;
  launchpad: { name: string; slug: string; url: string | null };
  people: Person[];
  repos: Repo[];
  evidence: EvidenceItem[]; // every row, oldest first
  latest: Map<string, EvidenceItem>;
  flags: FlagRow[];
  coverage: Coverage | null;
  researchCoverage: Record<string, number> | null;
  summary: Summary | null;
  activity: WeekActivity[];
  tokenSnapshots: Snapshot[];
  treasurySnapshots: Snapshot[];
  proposals: Proposal[];
  knownAccounts: Map<string, string>;
  raised: number | null;
};

export async function getProject(slug: string): Promise<ProjectDetail | null> {
  // DATE columns are read as text: Postgres drivers return Date objects (in the machine's time zone), SQLite returns "YYYY-MM-DD".
  const rows = await query<Record<string, unknown>>(
    `SELECT p.*, CAST(p.launch_date AS TEXT) AS launch_day, l.name AS launchpad_name, l.slug AS launchpad_slug
     FROM projects p JOIN launchpads l ON l.id = p.launchpad_id WHERE p.slug = ? AND p.status = 'active'`,
    [slug],
  );
  const p = rows[0];
  if (!p) return null;
  const id = Number(p.id);
  const [people, repos, evidence, flags, coverageRows, summaries, activity, tokenSnaps, treasurySnaps, proposals, known, raises] =
    await Promise.all([
      query<Record<string, unknown>>(
        `SELECT pe.id, pe.display_name, pe.is_anonymous, pe.x_handle, pe.github_username, pe.linkedin_url, pp.role, pp.source_url
         FROM project_people pp JOIN people pe ON pe.id = pp.person_id WHERE pp.project_id = ? ORDER BY pe.id`,
        [id],
      ),
      query<Record<string, unknown>>("SELECT owner, name, url, is_primary FROM repos WHERE project_id = ? ORDER BY is_primary DESC, id", [id]),
      query<EvidenceDb>("SELECT * FROM evidence WHERE project_id = ? ORDER BY last_checked_at, id", [id]),
      allFlags(id),
      query<Record<string, unknown>>("SELECT computed_at, scores_json, total FROM coverage_scores WHERE project_id = ? ORDER BY computed_at", [id]),
      query<Record<string, unknown>>("SELECT body_json, model, created_at FROM summaries WHERE project_id = ? ORDER BY created_at DESC, id DESC LIMIT 1", [id]),
      query<Record<string, unknown>>(
        `SELECT CAST(a.week_start AS TEXT) AS week_start, a.commits, r.owner || '/' || r.name AS repo
         FROM repo_weekly_activity a JOIN repos r ON r.id = a.repo_id WHERE r.project_id = ? ORDER BY a.week_start`,
        [id],
      ),
      query<Record<string, unknown>>("SELECT * FROM token_snapshots WHERE project_id = ? ORDER BY ts", [id]),
      query<Record<string, unknown>>("SELECT * FROM treasury_snapshots WHERE project_id = ? ORDER BY ts", [id]),
      query<Record<string, unknown>>("SELECT external_id, title, outcome, decided_at, source_url FROM proposals WHERE project_id = ? ORDER BY decided_at", [id]),
      query<Record<string, unknown>>("SELECT address, label FROM known_accounts"),
      query<Record<string, unknown>>("SELECT SUM(raised_usd) AS raised FROM raises WHERE project_id = ?", [id]),
    ]);
  const items = evidence.map(toItem);
  let coverage: Coverage | null = null;
  let researchCoverage: Record<string, number> | null = null;
  for (const r of coverageRows) {
    const s = json<Record<string, unknown>>(r.scores_json, {});
    if (s.version === "v2") {
      coverage = {
        scores: Object.fromEntries(CATEGORIES.map((c) => [c, s[c] == null ? null : Number(s[c])])) as Record<Category, number | null>,
        reasons: (s.reasons ?? {}) as Coverage["reasons"],
        evidenceIds: (s.evidence_ids ?? {}) as Coverage["evidenceIds"],
        total: Number(r.total),
        computedAt: ts(r.computed_at),
      };
    } else if (s.version === "v1-research-pass") {
      researchCoverage = s as Record<string, number>;
    }
  }
  const sum = summaries[0];
  return {
    id,
    slug: String(p.slug),
    name: String(p.name),
    ticker: (p.ticker as string) ?? null,
    category: String(p.category),
    launchDate: ts(p.launch_day),
    mint: (p.mint_address as string) ?? null,
    websiteUrl: (p.website_url as string) ?? null,
    appUrl: (p.app_url as string) ?? null,
    docsUrl: (p.docs_url as string) ?? null,
    xHandle: (p.x_handle as string) ?? null,
    launchpad: { name: String(p.launchpad_name), slug: String(p.launchpad_slug), url: (p.launchpad_url as string) ?? null },
    people: people.map((x) => ({
      id: Number(x.id),
      name: String(x.display_name),
      anonymous: bool(x.is_anonymous),
      role: String(x.role),
      sourceUrl: String(x.source_url),
      xHandle: (x.x_handle as string) ?? null,
      github: (x.github_username as string) ?? null,
      linkedin: (x.linkedin_url as string) ?? null,
    })),
    repos: repos.map((r) => ({ owner: String(r.owner), name: String(r.name), url: String(r.url), isPrimary: Boolean(bool(r.is_primary)) })),
    evidence: items,
    latest: latestByKey(items),
    flags: flags.get(id) ?? [],
    coverage,
    researchCoverage,
    summary: sum
      ? { body: normaliseBody(json<unknown>(sum.body_json, null)), model: String(sum.model), createdAt: ts(sum.created_at) }
      : null,
    activity: activity.map((a) => ({ weekStart: String(a.week_start), commits: Number(a.commits), repo: String(a.repo) })),
    tokenSnapshots: tokenSnaps.map((s) => ({ ...s, ts: ts(s.ts) })),
    treasurySnapshots: treasurySnaps.map((s) => ({ ...s, ts: ts(s.ts) })),
    proposals: proposals.map((x) => ({
      externalId: String(x.external_id),
      title: String(x.title),
      outcome: (x.outcome as string) ?? null,
      decidedAt: ts(x.decided_at),
      sourceUrl: String(x.source_url),
    })),
    knownAccounts: new Map(known.map((k) => [String(k.address), String(k.label)])),
    raised: num(raises[0]?.raised),
  };
}

export async function projectsByMint(): Promise<Map<string, ProjectSummaryRow>> {
  const rows = await listProjects();
  const mints = await query<{ slug: string; mint_address: string | null }>("SELECT slug, mint_address FROM projects");
  const bySlug = new Map(rows.map((r) => [r.slug, r]));
  const out = new Map<string, ProjectSummaryRow>();
  for (const m of mints) {
    const row = bySlug.get(m.slug);
    if (m.mint_address && row) out.set(m.mint_address, row);
  }
  return out;
}

export async function projectOptions(): Promise<{ slug: string; name: string }[]> {
  return query<{ slug: string; name: string }>("SELECT slug, name FROM projects WHERE status = 'active' ORDER BY name");
}

export async function freshness(): Promise<string | null> {
  const r = await query<{ t: unknown }>("SELECT MAX(last_checked_at) AS t FROM evidence");
  return ts(r[0]?.t);
}
