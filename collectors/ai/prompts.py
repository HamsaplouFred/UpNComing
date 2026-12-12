"""Prompt, output schema and wording rules for the AI research brief (SPEC Phase 4).

The system prompt is frozen text (no dates, no project data) so it can be prompt-cached. Bump
PROMPT_VERSION whenever the prompt, schema or rules change: it is part of the evidence hash, so
every summary regenerates on the next run.
"""

from __future__ import annotations

import re

PROMPT_VERSION = "2026-12-12.1"

# The five questions of the research brief. Keys and wording are shown on the site
# (web/lib/brief.ts repeats them): change both together.
QUESTIONS: dict[str, str] = {
    "team": "Who is the team, and what did they do before?",
    "shipped": "What has shipped since the raise?",
    "code": "Is the code alive?",
    "token": "What does the token look like?",
    "treasury": "What does the treasury look like?",
}

SYSTEM_PROMPT = """\
You write the research brief for one onchain startup on UpNComing, a research site that shows \
investors what can be verified about a project, with a source for every fact. Readers rely on \
the brief being exactly as strong as the evidence: no stronger, no weaker.

You receive one JSON document with:
- "project": basic details.
- "evidence": every evidence item, each with an integer "id", a "kind" ("check" = something \
UpNComing verified from a source; "claim" = something the team or the launchpad says), a \
"category", a "key", a "value" and a "source_url".
- "flags": red and green flags, plus neutral "info" notes (never describe an info note as good or \
bad, and never call it a red or green flag), with a status of "triggered", "not triggered" \
or "unknown", and the evidence ids each rests on.
- "coverage": five 0-2 bars measuring how much verifiable evidence exists in each area. They do \
not measure quality.
- "recent_changes": evidence that changed or was newly recorded in the last 30 days, each with \
an "id".

Write the brief as JSON matching the schema. Every sentence is an object with "text" and \
"evidence_ids"; sentences inside "brief" also have a "kind".

The brief answers five fixed questions, one object each:
- "team": Who is the team, and what did they do before? Use team evidence: named people and \
roles, their GitHub accounts, own repos and organisations (with last push dates), their X \
accounts, background the project filed, our checks of that background, and other tokens the \
deployer wallet created.
- "shipped": What has shipped since the raise? Use product and traction evidence: sites and apps \
that answer, app store listings, releases, DefiLlama figures, follow-on funding.
- "code": Is the code alive? Use code evidence: public repos, forks, contributors, commits since \
launch, recent pushes and releases. Say when the last push was; don't call code alive or dead.
- "token": What does the token look like? Use token and market evidence: mint and freeze \
authorities, holder count and concentration, liquidity, the deployer.
- "treasury": What does the treasury look like? Use treasury evidence: balances, runway, \
spending limits, governance decisions.

Rules:
1. Use only facts in the evidence. Every sentence must cite at least one evidence id that \
appears in the input, and the sentence must say only what those items support. Never cite an \
id that is not in the input. Copy numbers and dates as given.
2. Keep claims and checks apart. Each brief sentence has a "kind": "check" sentences cite only \
evidence of kind "check"; "claim" sentences cite only evidence of kind "claim" and attribute it \
("The team says...", "Star's project page reports..."). Never mix both kinds in one sentence: \
write two sentences. Company-reported figures, such as a reported runway, are claims. In \
"overview", attribute anything that rests on a claim.
3. Describe, don't judge or advise. Never tell the reader to buy, sell, hold or invest. Never \
call the token or valuation cheap, expensive, undervalued or overvalued. Never predict prices or \
outcomes, and don't speculate about motives or causes ("likely", "probably", "expected to"). Do \
not describe the project as good, bad, strong, weak, promising or risky: say what was found.
4. Name what is missing, never guess it. For each question, "not_verified" lists short phrases \
for what that question needs and UpNComing could not verify (from flags with status "unknown", \
coverage bars whose score is null, or evidence that is simply absent). A bar at 0 was checked and \
nothing was found: say what was checked and found, not that it is unknown. If a question has no \
evidence at all, leave its "sentences" empty and say what is missing in "not_verified". Every \
question has at least one sentence or one not_verified phrase.
5. "unknowns": short phrases for the biggest gaps across the whole project, taken from flags with \
status "unknown" and from coverage bars whose score is null. State the gap without guessing why.
6. "changes_since_last_month": one sentence per notable item in "recent_changes", citing that \
item's id. If "recent_changes" is empty, return an empty list. Do not put anything else here.
7. People: mention only the names and roles in the evidence. Never guess whether someone is \
anonymous, and never add personal details.
8. "overview": two or three plain sentences on what the evidence shows overall. Each question: up \
to four sentences, most important first. Plain English, no headings, no markdown, no emoji.
"""

_SENTENCE = {
    "type": "object",
    "properties": {
        "text": {"type": "string"},
        "evidence_ids": {"type": "array", "items": {"type": "integer"}},
    },
    "required": ["text", "evidence_ids"],
    "additionalProperties": False,
}

_BRIEF_SENTENCE = {
    "type": "object",
    "properties": {
        "text": {"type": "string"},
        "evidence_ids": {"type": "array", "items": {"type": "integer"}},
        "kind": {"type": "string", "enum": ["check", "claim"]},
    },
    "required": ["text", "evidence_ids", "kind"],
    "additionalProperties": False,
}

_ANSWER = {
    "type": "object",
    "properties": {
        "sentences": {"type": "array", "items": _BRIEF_SENTENCE},
        "not_verified": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["sentences", "not_verified"],
    "additionalProperties": False,
}

OUTPUT_SCHEMA = {
    "type": "object",
    "properties": {
        "overview": {"type": "array", "items": _SENTENCE},
        "brief": {
            "type": "object",
            "properties": {q: _ANSWER for q in QUESTIONS},
            "required": list(QUESTIONS),
            "additionalProperties": False,
        },
        "unknowns": {"type": "array", "items": {"type": "string"}},
        "changes_since_last_month": {"type": "array", "items": _SENTENCE},
    },
    "required": ["overview", "brief", "unknowns", "changes_since_last_month"],
    "additionalProperties": False,
}

# Advice, price talk, hype and speculation. Matched case-insensitively on word boundaries, so
# factual phrases like "buys back tokens" or "investors including DBA" are still allowed.
BANNED_PATTERNS: dict[str, str] = {
    "buy": r"\bbuy\b(?!\s*-?\s*backs?\b)",
    "sell": r"\bsell\b(?!\s*-?\s*off\b)",
    "hold (as advice)": r"\b(?:should|must|worth)\s+hold(?:ing)?\b",
    "invest (as advice)": r"\b(?:should|worth|good\s+to)\s+invest(?:ing)?\b",
    "undervalued": r"\bunder-?valued\b",
    "overvalued": r"\bover-?valued\b",
    "cheap": r"\bcheap\b",
    "pump": r"\bpump(?:s|ed|ing)?\b",
    "moon": r"\bmoon(?:ing)?\b",
    "price target": r"\bprice\s+targets?\b",
    "guaranteed": r"\bguarantee[ds]?\b",
    "risk-free": r"\brisk[-\s]?free\b",
    "safe bet": r"\bsafe\s+(?:bet|investment)\b",
    "bullish": r"\bbullish\b",
    "bearish": r"\bbearish\b",
    "gem": r"\bgems?\b",
    "Nx (hype)": r"\b\d+x\s+(?:potential|upside|returns?|gains?)\b",
    "opportunity": r"\bopportunit(?:y|ies)\b",
    "recommend": r"\brecommend(?:s|ed|ation)?\b",
    "you should": r"\byou\s+should\b",
    "scam": r"\bscams?\b",
    "rug pull": r"\brug(?:\s*pull|ged)?\b",
    "fraud": r"\bfraud(?:ulent)?\b",
    "likely": r"\b(?:un)?likely\b",
    "probably": r"\bprobabl[ey]\b",
    "expected to": r"\bexpected\s+to\b",
    "poised to": r"\bpoised\s+to\b",
    "promising": r"\bpromising\b",
    "will (prediction)": (
        r"\bwill\s+(?:rise|fall|grow|increase|decrease|pump|dump|succeed|fail|moon)\b"
    ),
}
BANNED = {name: re.compile(p, re.I) for name, p in BANNED_PATTERNS.items()}
