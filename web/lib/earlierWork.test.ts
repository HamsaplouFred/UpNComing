import { describe, expect, test } from "bun:test";
import { deployerTokens, githubWork, stateCounts, stateOf } from "./earlierWork";
import type { EvidenceItem } from "./types";

const NOW = new Date("2026-12-12T00:00:00Z");
const item = (key: string, value: Record<string, unknown>, id = 1): EvidenceItem => ({
  id, key, kind: "check", category: "team", value, sourceUrl: "https://github.com/x", fetchedAt: null, lastCheckedAt: null, collector: "founders",
});

describe("earlier work", () => {
  test("active within 180 days, quiet after, unknown without a date", () => {
    expect(stateOf("2026-11-01T00:00:00Z", NOW)).toBe("active");
    expect(stateOf("2025-01-01T00:00:00Z", NOW)).toBe("quiet");
    expect(stateOf(null, NOW)).toBe("unknown");
    expect(stateOf("not a date", NOW)).toBe("unknown");
  });

  test("leaves out the project's own repos and organisation", () => {
    const latest = new Map([
      ["team.github_top_repos:Sam", item("team.github_top_repos:Sam", { repos: [
        { name: "sam/old-dex", pushed_at: "2024-02-01T00:00:00Z" },
        { name: "acme/app", pushed_at: "2026-12-01T00:00:00Z" },
        { name: "sam/tool", pushed_at: "2026-10-01T00:00:00Z" },
      ] })],
      ["team.github_orgs:Sam", item("team.github_orgs:Sam", { orgs: [
        { login: "acme", url: "https://github.com/acme", last_push: "2026-12-01T00:00:00Z" },
        { login: "oldco", url: "https://github.com/oldco", last_push: "2023-05-01T00:00:00Z" },
        { login: "nopush", url: "https://github.com/nopush", last_push: null },
      ] }, 2)],
    ]);
    const w = githubWork(latest, "sam", ["ACME"], NOW);
    expect(w.repos.map((r) => [r.name, r.state])).toEqual([["sam/old-dex", "quiet"], ["sam/tool", "active"]]);
    expect(w.orgs.map((o) => [o.name, o.state])).toEqual([["oldco", "quiet"], ["nopush", "unknown"]]);
    expect(stateCounts(w.repos)).toBe("1 active, 1 quiet");
    expect(stateCounts(w.orgs)).toBe("1 quiet, 1 with no push date");
  });

  test("nothing checked yet gives empty lists, not zero activity", () => {
    const w = githubWork(new Map(), "sam", [], NOW);
    expect(w.repos).toEqual([]);
    expect(w.reposItem).toBeUndefined();
  });

  test("deployer's other tokens carry their pool status; unchecked market stays null", () => {
    const latest = new Map([
      ["token.deployer_mints", item("token.deployer_mints", { deployer: "Dep", other_mints: ["A", "B"], scanned_tx: 40, capped: false })],
      ["token.deployer_mints_market", item("token.deployer_mints_market", { mints: { A: { pool_found: false } } }, 2)],
    ]);
    const d = deployerTokens(latest)!;
    expect(d.tokens).toEqual([{ mint: "A", poolFound: false, liquidityUsd: null }, { mint: "B", poolFound: null, liquidityUsd: null }]);
    expect(deployerTokens(new Map())).toBeNull();
  });
});
