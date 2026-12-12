/**
 * A founder's earlier work, read from the founders and onchain collectors' evidence: their own
 * GitHub repos, the GitHub organisations they publicly belong to, and other tokens the project's
 * deployer wallet created. "Active" and "quiet" come from the last push date and are worked out
 * here, so a stored record never goes stale.
 */
import type { EvidenceItem } from "./types";

/** No public push for this long reads as quiet. It says nothing about whether the work stopped. */
export const QUIET_DAYS = 180;

export type WorkState = "active" | "quiet" | "unknown";
export type Work = { name: string; url: string; lastPush: string | null; state: WorkState };

export function stateOf(lastPush: string | null | undefined, now: Date): WorkState {
  if (!lastPush) return "unknown";
  const t = Date.parse(lastPush);
  if (Number.isNaN(t)) return "unknown";
  return now.getTime() - t <= QUIET_DAYS * 86_400_000 ? "active" : "quiet";
}

type RawRepo = { name?: unknown; pushed_at?: unknown };
type RawOrg = { login?: unknown; url?: unknown; last_push?: unknown };
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/**
 * `thisProject` holds lowercase GitHub owners that are the project itself (its github_owner and
 * repo owners): work there is this project, not earlier work, so it is left out.
 */
export function githubWork(
  latest: Map<string, EvidenceItem>,
  login: string,
  thisProject: string[],
  now: Date,
): { repos: Work[]; orgs: Work[]; reposItem?: EvidenceItem; orgsItem?: EvidenceItem } {
  const find = (prefix: string) => [...latest.values()].find((i) => i.key.toLowerCase() === `${prefix}${login.toLowerCase()}`);
  const reposItem = find("team.github_top_repos:");
  const orgsItem = find("team.github_orgs:");
  const skip = new Set(thisProject.map((o) => o.toLowerCase()));
  const repos = ((reposItem?.value.repos ?? []) as RawRepo[]).flatMap((r) => {
    const name = str(r.name);
    if (!name || skip.has(name.split("/")[0]!.toLowerCase())) return [];
    const lastPush = str(r.pushed_at);
    return [{ name, url: `https://github.com/${name}`, lastPush, state: stateOf(lastPush, now) }];
  });
  const orgs = ((orgsItem?.value.orgs ?? []) as RawOrg[])
    .filter((o) => str(o.login) !== null && !skip.has(String(o.login).toLowerCase()))
    .map((o) => {
      const lastPush = str(o.last_push);
      return { name: String(o.login), url: str(o.url) ?? `https://github.com/${String(o.login)}`, lastPush, state: stateOf(lastPush, now) };
    });
  return { repos, orgs, reposItem, orgsItem };
}

/** "2 active, 1 quiet" (unknown counted only when there is one). */
export function stateCounts(list: Work[]): string {
  const n = (s: WorkState) => list.filter((w) => w.state === s).length;
  return [n("active") && `${n("active")} active`, n("quiet") && `${n("quiet")} quiet`, n("unknown") && `${n("unknown")} with no push date`]
    .filter(Boolean)
    .join(", ");
}

export type EarlierToken = { mint: string; poolFound: boolean | null; liquidityUsd: number | null };

/** Other tokens this project's deployer wallet created, with whether each still has a pool. */
export function deployerTokens(latest: Map<string, EvidenceItem>): { deployer: string; tokens: EarlierToken[]; scanned: number; capped: boolean; item: EvidenceItem } | null {
  const item = latest.get("token.deployer_mints");
  if (!item) return null;
  const market = (latest.get("token.deployer_mints_market")?.value.mints ?? {}) as Record<string, { pool_found?: boolean; liquidity_usd?: number | null }>;
  const mints = (item.value.other_mints ?? []) as string[];
  return {
    deployer: String(item.value.deployer ?? ""),
    tokens: mints.map((m) => ({ mint: m, poolFound: market[m]?.pool_found ?? null, liquidityUsd: market[m]?.liquidity_usd ?? null })),
    scanned: Number(item.value.scanned_tx ?? 0),
    capped: Boolean(item.value.capped),
    item,
  };
}
