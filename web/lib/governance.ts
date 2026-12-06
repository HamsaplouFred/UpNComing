import type { EvidenceItem } from "@/lib/types";

/** Futarchy governance from the onchain DAO read (collectors/sources/futarchy.py). Three honest states:
 * not checked (unknown), checked and no DAO found, or a DAO with its proposal counts. */
export type Governance =
  | { state: "unknown" }
  | { state: "none"; sourceUrl: string; checkedAt: string | null }
  | { state: "dao"; proposals: number; passed: number; failed: number; open: number; sourceUrl: string; checkedAt: string | null };

const n = (x: unknown) => (typeof x === "number" ? x : 0);

export function governanceOf(latest: Map<string, EvidenceItem>): Governance {
  const dao = latest.get("treasury.futarchy_dao");
  if (!dao) return { state: "unknown" };
  const at = { sourceUrl: dao.sourceUrl, checkedAt: dao.lastCheckedAt };
  if (!dao.value.found) return { state: "none", ...at };
  const v = dao.value;
  return { state: "dao", proposals: n(v.proposals_found), passed: n(v.passed), failed: n(v.failed), open: n(v.pending) + n(v.draft), ...at };
}

export function governanceText(g: Governance): string {
  if (g.state === "unknown") return "? Unknown: not checked yet";
  if (g.state === "none") return "No futarchy DAO found onchain for this token";
  if (g.proposals === 0) return "Futarchy DAO found; no proposals found";
  const parts = [`${g.passed} passed`, `${g.failed} failed`, g.open ? `${g.open} open` : ""].filter(Boolean);
  return `Futarchy DAO: ${g.proposals} proposal${g.proposals === 1 ? "" : "s"} (${parts.join(", ")})`;
}
