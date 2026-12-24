import { describe, expect, test } from "bun:test";
import type { ProjectDetail } from "./data";
import { memoFilename, memoMarkdown } from "./memo";
import type { EvidenceItem } from "./types";

const ev = (id: number, key: string, kind: "check" | "claim", value: Record<string, unknown> = {}): EvidenceItem => ({
  id, key, kind, category: key.split(".")[0]!, value, sourceUrl: `https://src.example/${id}`, fetchedAt: "2026-12-01T00:00:00Z", lastCheckedAt: "2026-12-10T00:00:00Z", collector: "t",
});
const evidence = [ev(1, "code.repo:seal/app", "check"), ev(2, "treasury.claim:runway", "claim", { runway_months: 14 }), ev(3, "market.dexscreener", "check")];

function project(summary: ProjectDetail["summary"]): ProjectDetail {
  return {
    id: 1, slug: "seal", name: "Seal", ticker: "SEAL", category: "utility", launchDate: "2026-11-01T00:00:00Z", mint: null, websiteUrl: null, appUrl: null,
    docsUrl: null, xHandle: null, launchpad: { name: "Star", slug: "star", url: null },
    people: [{ id: 5, name: "Ana", anonymous: null, role: "founder", sourceUrl: "https://star.fun/seal", xHandle: "ana", github: null, linkedin: null }],
    repos: [], evidence, latest: new Map(evidence.map((e) => [e.key, e])),
    flags: [{ ruleId: "no_public_code", color: "red", triggered: false, detail: "", evidenceIds: [1] }],
    coverage: null, researchCoverage: null, summary, activity: [], tokenSnapshots: [], treasurySnapshots: [], proposals: [], knownAccounts: new Map(), raised: null,
  };
}

const gap = { sentences: [], not_verified: ["No team evidence."] };

describe("due-diligence export", () => {
  test("brief answers, claims marked, unknown stays Unknown, cited sources listed once", () => {
    const md = memoMarkdown(
      project({
        model: "m",
        createdAt: "2026-12-11T00:00:00Z",
        body: {
          overview: [{ text: "Seal has public code.", evidence_ids: [1] }],
          brief: {
            team: gap, shipped: gap, token: gap, utility: gap,
            code: { sentences: [{ text: "The repo seal/app is public.", evidence_ids: [1], kind: "check" }], not_verified: [] },
            treasury: { sentences: [{ text: "Star reports 14 months of runway.", evidence_ids: [2], kind: "claim" }], not_verified: [] },
          },
          unknowns: ["Holder count"],
          changes_since_last_month: [],
        },
      }),
      "https://upncoming.xyz",
      new Date("2026-12-12T00:00:00Z"),
    );
    expect(md).toContain("# Seal ($SEAL): due diligence");
    expect(md).toContain("- Raised: Unknown");
    expect(md).toContain("### Is the code alive?\n\n- The repo seal/app is public. [1]");
    expect(md).toContain("- (claim) Star reports 14 months of runway. [2]");
    expect(md).toContain("- Not verified: No team evidence.");
    expect(md).toContain("[1] check, code.repo:seal/app: https://src.example/1");
    expect(md).toContain("[2] claim, treasury.claim:runway");
    expect(md).not.toContain("[3]"); // never cited, so not listed
    expect(md.match(/^\[1\] /gm)).toHaveLength(1);
  });

  test("no brief yet says so", () => {
    expect(memoMarkdown(project(null), "https://upncoming.xyz")).toContain("No brief yet");
  });

  test("file name carries the slug and date", () => {
    expect(memoFilename("seal", new Date("2026-12-12T10:00:00Z"))).toBe("seal-due-diligence-2026-12-12.md");
  });
});
