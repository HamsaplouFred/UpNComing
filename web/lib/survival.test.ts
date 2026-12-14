import { describe, expect, test } from "bun:test";
import { ageBands, bothAlive, survival } from "./survival";
import type { ProjectSummaryRow } from "./types";

const NOW = Date.parse("2026-12-06T00:00:00Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

const row = (o: { pad: string; raised: number | null; liq: number | null; noPool?: boolean; push: string | null }) =>
  ({
    launchpad: o.pad,
    raiseDate: o.raised === null ? null : daysAgo(o.raised),
    liquidity: { value: o.liq, sourceUrl: null, checkedAt: null },
    noPool: o.noPool ?? false,
    lastPush: { value: o.push, sourceUrl: null, checkedAt: null },
  }) as unknown as ProjectSummaryRow;

describe("survival", () => {
  const rows = [
    row({ pad: "Star", raised: 100, liq: 50_000, push: daysAgo(3) }), // alive both
    row({ pad: "Star", raised: 40, liq: 2_000, push: daysAgo(60) }), // dead both
    row({ pad: "MetaDAO", raised: 40, liq: null, noPool: true, push: null }), // no pool = dead, code unknown
    row({ pad: "MetaDAO", raised: 3, liq: 99_000, push: daysAgo(1) }), // too young for any cohort
    row({ pad: "MetaDAO", raised: null, liq: 99_000, push: daysAgo(1) }), // no raise date: left out
  ];
  const out = survival(rows, NOW);
  const find = (pad: string, age: number) => out.find((r) => r.launchpad === pad && r.age === age);

  test("cohorts only hold raises at least that old", () => {
    expect(find("All launchpads", 7)?.market.total).toBe(3);
    expect(find("All launchpads", 90)?.market.total).toBe(1);
  });
  test("unknown stays unknown, no pool counts as dead", () => {
    expect(find("MetaDAO", 30)?.market).toEqual({ alive: 0, dead: 1, unknown: 0, total: 1 });
    expect(find("MetaDAO", 30)?.code).toEqual({ alive: 0, dead: 0, unknown: 1, total: 1 });
  });
  test("both needs both known alive", () => {
    expect(find("Star", 30)?.both).toEqual({ alive: 1, dead: 1, unknown: 0, total: 2 });
    expect(bothAlive(true, null)).toBeNull();
    expect(bothAlive(false, null)).toBe(false);
  });
});

describe("ageBands", () => {
  test("each raise lands in exactly one band, by the same ages as the cohorts", () => {
    const rows = [3, 7, 29, 30, 90, 400, null].map((d) => row({ pad: "Star", raised: d, liq: null, push: null }));
    const sizes = ageBands(rows, NOW).map((b) => [b.label, b.projects.length]);
    expect(sizes).toEqual([
      ["Under 7 days", 1],
      ["7 to 30 days", 2],
      ["30 to 90 days", 1],
      ["90+ days", 2],
      ["Raise date unknown", 1],
    ]);
  });
});
