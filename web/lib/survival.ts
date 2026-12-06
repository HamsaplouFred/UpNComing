import type { ProjectSummaryRow } from "@/lib/types";

/** Raise survival: of the raises at least N days old, how many still show signs of life today.
 * shortcut: uses today's evidence, not the state exactly N days after each raise, because hourly
 * token_snapshots only start on 2 Dec 2026; switch to snapshot-at-age once history covers 90 days. */

export const AGES = [7, 30, 90] as const;
export const MIN_LIQUIDITY_USD = 10_000;
export const CODE_QUIET_DAYS = 30;
const DAY = 86_400_000;

export type Signal = true | false | null; // null = unknown, never counted as alive or dead

export type Tally = { alive: number; dead: number; unknown: number; total: number };
export type CohortRow = { launchpad: string; age: number; market: Tally; code: Tally; both: Tally };

export function marketAlive(p: ProjectSummaryRow): Signal {
  if (p.noPool) return false;
  if (p.liquidity.value === null) return null;
  return p.liquidity.value >= MIN_LIQUIDITY_USD;
}

export function codeAlive(p: ProjectSummaryRow, now: number): Signal {
  if (!p.lastPush.value) return null;
  return now - Date.parse(p.lastPush.value) <= CODE_QUIET_DAYS * DAY;
}

/** Both alive only when both are known alive; dead if either is known dead; otherwise unknown. */
export function bothAlive(a: Signal, b: Signal): Signal {
  if (a === false || b === false) return false;
  if (a === true && b === true) return true;
  return null;
}

function tally(signals: Signal[]): Tally {
  return {
    alive: signals.filter((s) => s === true).length,
    dead: signals.filter((s) => s === false).length,
    unknown: signals.filter((s) => s === null).length,
    total: signals.length,
  };
}

export function ageDays(p: ProjectSummaryRow, now: number): number | null {
  return p.raiseDate ? Math.floor((now - Date.parse(p.raiseDate)) / DAY) : null;
}

export function survival(projects: ProjectSummaryRow[], now = Date.now()): CohortRow[] {
  const pads = [...new Set(projects.map((p) => p.launchpad))].sort();
  return ["All launchpads", ...pads].flatMap((launchpad) =>
    AGES.map((age) => {
      const cohort = projects.filter(
        (p) => (launchpad === "All launchpads" || p.launchpad === launchpad) && (ageDays(p, now) ?? -1) >= age,
      );
      const market = cohort.map(marketAlive);
      const code = cohort.map((p) => codeAlive(p, now));
      return {
        launchpad,
        age,
        market: tally(market),
        code: tally(code),
        both: tally(market.map((m, i) => bothAlive(m, code[i] ?? null))),
      };
    }),
  );
}
