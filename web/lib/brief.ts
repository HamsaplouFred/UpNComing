/**
 * The AI research brief stored in `summaries.body_json` (collectors/ai/summarize.py). Briefs made
 * before prompt 2026-12-12.1 have the older shape (overview, checks, claims); both still render
 * until the daily job regenerates them.
 */
import { QUESTIONS, type QuestionKey } from "./aiRules";

export type Cited = { text: string; evidence_ids: number[] };
export type BriefSentence = Cited & { kind: "check" | "claim" };
export type Answer = { sentences: BriefSentence[]; not_verified: string[] };

export type BriefBody = {
  overview: Cited[];
  brief: Record<QuestionKey, Answer>;
  unknowns: string[];
  changes_since_last_month: Cited[];
};

export type LegacyBody = {
  overview: Cited[];
  checks: Cited[];
  claims: Cited[];
  unknowns: string[];
  changes_since_last_month: Cited[];
};

export type AnyBriefBody = BriefBody | LegacyBody;

export const QUESTION_KEYS = Object.keys(QUESTIONS) as QuestionKey[];
export { QUESTIONS };

export function isBrief(body: AnyBriefBody): body is BriefBody {
  return typeof (body as BriefBody).brief === "object" && (body as BriefBody).brief !== null;
}

const EMPTY: LegacyBody = { overview: [], checks: [], claims: [], unknowns: [], changes_since_last_month: [] };

/** Whatever the database holds, as one of the two shapes; anything malformed renders as empty. */
export function normaliseBody(raw: unknown): AnyBriefBody {
  if (!raw || typeof raw !== "object") return EMPTY;
  const b = raw as Record<string, unknown>;
  const list = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  const base = { overview: list<Cited>(b.overview), unknowns: list<string>(b.unknowns), changes_since_last_month: list<Cited>(b.changes_since_last_month) };
  if (b.brief && typeof b.brief === "object") {
    const brief = b.brief as Record<string, Partial<Answer>>;
    return {
      ...base,
      brief: Object.fromEntries(
        QUESTION_KEYS.map((k) => [k, { sentences: list<BriefSentence>(brief[k]?.sentences), not_verified: list<string>(brief[k]?.not_verified) }]),
      ) as Record<QuestionKey, Answer>,
    };
  }
  return { ...base, checks: list<Cited>(b.checks), claims: list<Cited>(b.claims) };
}
