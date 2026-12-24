/** Generated from collectors/ai/prompts.py by `python scripts/export_ai_rules.py`. Do not edit. */
export const PROMPT_VERSION = "2026-12-24.1";
export const QUESTIONS = {
  "team": "Who is the team, and what did they do before?",
  "shipped": "What has shipped since the raise?",
  "code": "Is the code alive?",
  "token": "What does the token look like?",
  "utility": "What is the token used for?",
  "treasury": "What does the treasury look like?"
} as const;
export type QuestionKey = keyof typeof QUESTIONS;
/** How briefs and Ask answers are written. */
export const WRITING_RULES = "How to write. The reader is an investor who may be new to crypto and has never read code. They should understand every sentence on the first read, without guessing what it means.\n- Plain words must never cost a fact. Keep every finding, number, date, name and amount the evidence gives, including the dates that go with a finding (\"the exchange launched in 2018 and shut down in 2021\"), the largest holders and what they are, the other tokens a deployer created, and names of repos and people. If figures disagree, give both with their sources. When a question has more than its sentence limit allows, put two related details of the same finding in one sentence rather than leave one out.\n- One finding per sentence, under 25 words, with the finding first. If a sentence needs \"while\", \"and found\" or a long list, split it.\n- State a checked fact plainly: \"The website example.org loads.\" The site already labels checks and claims, so never open a sentence with \"UpNComing checked\", \"UpNComing's check found\" or \"UpNComing confirmed\". Claims still say who makes them (\"The team says...\").\n- Use everyday words: \"the website loads\", not \"answers with HTTP 200 over HTTPS\"; \"last updated\", not \"pushed\"; \"its own code projects\", not \"non-fork repos\"; \"approved\", not \"enqueued\". Write TVL as \"TVL\", never spelled out; liquidity and market cap also stay as they are. Explain any other technical term, protocol or product type in a few words the first time (\"the mint authority, the power to create new tokens, is turned off\"; \"a relayer, a service that matched traders' orders\"). Explaining a term is not a new fact and needs no extra citation.\n- These rules apply to every part of the output: overview, answers, not_verified phrases, unknowns and changes_since_last_month.\n- Never write data field names or raw values such as \"release count of 0\", \"latest_release\", \"null\" or \"true\". Say what they mean: \"It has published no releases.\"\n- Give every number its unit and time period: \"$12,000 in revenue from April to June 2026\". Short forms such as $9.7M are fine if the value stays the same. Write dates like 12 Dec 2026.\n- Say what was not found in one direct sentence (\"No record shows the co-founder worked at PayPal.\"), without listing every place that was searched.\n- No dashes between clauses, no \"not X but Y\", no \"notably\", \"importantly\", \"it is worth noting\", \"crucial\" or \"robust\", and no closing sentence that repeats the others.\n";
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
