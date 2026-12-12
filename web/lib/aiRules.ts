/** Generated from collectors/ai/prompts.py by `python scripts/export_ai_rules.py`. Do not edit. */
export const PROMPT_VERSION = "2026-12-12.1";
export const QUESTIONS = {
  "team": "Who is the team, and what did they do before?",
  "shipped": "What has shipped since the raise?",
  "code": "Is the code alive?",
  "token": "What does the token look like?",
  "treasury": "What does the treasury look like?"
} as const;
export type QuestionKey = keyof typeof QUESTIONS;
/** Advice, price talk, hype and speculation (case-insensitive). */
export const BANNED: [string, RegExp][] = [
  ["buy", new RegExp("\\bbuy\\b(?!\\s*-?\\s*backs?\\b)", "i")],
  ["sell", new RegExp("\\bsell\\b(?!\\s*-?\\s*off\\b)", "i")],
  ["hold (as advice)", new RegExp("\\b(?:should|must|worth)\\s+hold(?:ing)?\\b", "i")],
  ["invest (as advice)", new RegExp("\\b(?:should|worth|good\\s+to)\\s+invest(?:ing)?\\b", "i")],
  ["undervalued", new RegExp("\\bunder-?valued\\b", "i")],
  ["overvalued", new RegExp("\\bover-?valued\\b", "i")],
  ["cheap", new RegExp("\\bcheap\\b", "i")],
  ["pump", new RegExp("\\bpump(?:s|ed|ing)?\\b", "i")],
  ["moon", new RegExp("\\bmoon(?:ing)?\\b", "i")],
  ["price target", new RegExp("\\bprice\\s+targets?\\b", "i")],
  ["guaranteed", new RegExp("\\bguarantee[ds]?\\b", "i")],
  ["risk-free", new RegExp("\\brisk[-\\s]?free\\b", "i")],
  ["safe bet", new RegExp("\\bsafe\\s+(?:bet|investment)\\b", "i")],
  ["bullish", new RegExp("\\bbullish\\b", "i")],
  ["bearish", new RegExp("\\bbearish\\b", "i")],
  ["gem", new RegExp("\\bgems?\\b", "i")],
  ["Nx (hype)", new RegExp("\\b\\d+x\\s+(?:potential|upside|returns?|gains?)\\b", "i")],
  ["opportunity", new RegExp("\\bopportunit(?:y|ies)\\b", "i")],
  ["recommend", new RegExp("\\brecommend(?:s|ed|ation)?\\b", "i")],
  ["you should", new RegExp("\\byou\\s+should\\b", "i")],
  ["scam", new RegExp("\\bscams?\\b", "i")],
  ["rug pull", new RegExp("\\brug(?:\\s*pull|ged)?\\b", "i")],
  ["fraud", new RegExp("\\bfraud(?:ulent)?\\b", "i")],
  ["likely", new RegExp("\\b(?:un)?likely\\b", "i")],
  ["probably", new RegExp("\\bprobabl[ey]\\b", "i")],
  ["expected to", new RegExp("\\bexpected\\s+to\\b", "i")],
  ["poised to", new RegExp("\\bpoised\\s+to\\b", "i")],
  ["promising", new RegExp("\\bpromising\\b", "i")],
  ["will (prediction)", new RegExp("\\bwill\\s+(?:rise|fall|grow|increase|decrease|pump|dump|succeed|fail|moon)\\b", "i")],
];
