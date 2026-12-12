import { describe, expect, test } from "bun:test";
import { type AskPack, cleanQuestion, validateAnswer } from "./ask";
import { sameOrigin } from "./origin";

const PACK: AskPack = {
  project: { name: "Seal", ticker: "SEAL", launchpad: "Star", category: "utility", launch_date: "2026-11-01" },
  evidence: [
    { id: 10, kind: "check", category: "code", key: "code.repo:seal/app", value: "{}", source: "https://github.com/seal/app" },
    { id: 11, kind: "claim", category: "treasury", key: "treasury.claim:runway", value: "{}", source: "https://star.fun/seal" },
  ],
  flags: [],
};
const ok = (answer: unknown[], not_in_evidence: string[] = []) => JSON.stringify({ answer, not_in_evidence });

describe("ask answers are checked before they're shown", () => {
  test("a cited, correctly labelled answer passes", () => {
    const r = validateAnswer(
      ok([
        { text: "The repo seal/app is public.", evidence_ids: [10], kind: "check" },
        { text: "Star's page reports a 14-month runway.", evidence_ids: [11], kind: "claim" },
      ]),
      PACK,
    );
    expect(r.errors).toEqual([]);
    expect(r.answer?.answer).toHaveLength(2);
  });

  test("saying the evidence can't answer is a valid answer", () => {
    expect(validateAnswer(ok([], ["The evidence has no price data."]), PACK).errors).toEqual([]);
  });

  test.each([
    [ok([{ text: "x", evidence_ids: [99], kind: "check" }]), "cites ids not in the evidence"],
    [ok([{ text: "x", evidence_ids: [], kind: "check" }]), "cites no evidence ids"],
    [ok([{ text: "Runway is 14 months.", evidence_ids: [11], kind: "check" }]), "a check sentence cites claim evidence"],
    [ok([{ text: "Code is public.", evidence_ids: [10], kind: "claim" }]), "a claim sentence cites check evidence"],
    [ok([{ text: "You should buy now.", evidence_ids: [10], kind: "check" }]), 'banned wording "buy"'],
    [ok([], ["It will probably moon."]), 'banned wording "probably"'],
    [ok([]), "at least one sentence"],
    ["not json", "not JSON"],
    [JSON.stringify({ answer: "nope" }), "does not match the schema"],
  ])("rejects %s", (raw, expected) => {
    const r = validateAnswer(raw, PACK);
    expect(r.answer).toBeNull();
    expect(r.errors.join(" | ")).toContain(expected);
  });

  test("questions are one trimmed line of 3 to 300 characters", () => {
    expect(cleanQuestion("  who\n is   the team? ")).toBe("who is the team?");
    expect(cleanQuestion("hi")).toBeNull();
    expect(cleanQuestion("x".repeat(301))).toBeNull();
    expect(cleanQuestion(42)).toBeNull();
  });

  test("only our own pages may call it", () => {
    const req = (origin: string | null) =>
      new Request("https://upncoming.xyz/api/ask", { method: "POST", headers: origin ? { origin } : {} });
    expect(sameOrigin(req("https://upncoming.xyz"))).toBe(true);
    expect(sameOrigin(req("https://evil.example"))).toBe(false);
    expect(sameOrigin(req(null))).toBe(false);
  });
});
