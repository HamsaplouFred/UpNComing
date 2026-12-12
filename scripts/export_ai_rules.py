"""Write web/lib/aiRules.ts (the brief's questions and the banned wording) from
collectors/ai/prompts.py, so the site's Ask feature checks answers by the same rules.

Run: python scripts/export_ai_rules.py
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from collectors.ai.prompts import BANNED_PATTERNS, PROMPT_VERSION, QUESTIONS, WRITING_RULES  # noqa: E402

out = "/** Generated from collectors/ai/prompts.py by `python scripts/export_ai_rules.py`. "
out += "Do not edit. */\n"
out += f"export const PROMPT_VERSION = {json.dumps(PROMPT_VERSION)};\n"
out += "export const QUESTIONS = " + json.dumps(QUESTIONS, indent=2) + " as const;\n"
out += "export type QuestionKey = keyof typeof QUESTIONS;\n"
out += "/** How briefs and Ask answers are written. */\n"
out += f"export const WRITING_RULES = {json.dumps(WRITING_RULES)};\n"
out += "/** Advice, price talk, hype and speculation (case-insensitive). */\n"
out += "export const BANNED: [string, RegExp][] = [\n"
for name, pattern in BANNED_PATTERNS.items():
    out += f'  [{json.dumps(name)}, new RegExp({json.dumps(pattern)}, "i")],\n'
out += "];\n"
(ROOT / "web" / "lib" / "aiRules.ts").write_text(out)
print(f"wrote {len(QUESTIONS)} questions, {len(BANNED_PATTERNS)} banned patterns")
