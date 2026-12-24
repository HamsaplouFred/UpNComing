"""What the token is for: which uses the project's own website states for its token.

A reviewer's point (24 Dec 2026): many startups launch a token only to fund the team from trading
fees, and the token itself has no use. The website collector saves the site's sentences that talk
about a token (`token.site_text`); this step asks Claude which of them state a use for this
project's own token, and records the answer as a claim (`token.stated_uses`), quoting the site.

Claude is only asked again when those sentences change. Every quote must be one of the site's
sentences word for word, or it is dropped. The red flag `no_token_use` (collectors/flags/rules.py)
reads the result, together with the futarchy check (holders deciding treasury proposals is a use).
"""

from __future__ import annotations

import hashlib
import json
import logging
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from collectors.evidence import record_evidence
from collectors.flags.view import latest_items
from collectors.logs import log
from collectors.models import Project

logger = logging.getLogger("collectors.token_use")
PROMPT_VERSION = "2026-12-24.1"
USES = (
    "governance",
    "staking",
    "revenue to holders",
    "paying in the product",
    "access or discounts",
    "other",
)
SYSTEM = (
    "You read sentences from one crypto startup's own website and find the ones that say what "
    "THIS project's own token is used for. Return each use with the sentence that states it, "
    "copied exactly.\n"
    "Uses: governance (holders vote or decide), staking, revenue to holders (fee share, "
    "buybacks, burns funded by revenue), paying in the product (the token pays for the service "
    "or its fees), access or discounts (holding unlocks features, tiers or lower fees), other "
    "(a different concrete use; say it in `note`).\n"
    "Not uses: trading fees or a token sale that fund the team; the token merely existing or "
    'trading; other tokens the product handles ("swap any token", USDC payments); the product '
    "or company name when it happens to match the ticker; a use the site says the token does "
    'NOT have. A planned use counts if the site states it plainly; put "planned" in `note`.\n'
    "If no sentence states a use, return an empty list. Never invent a use the sentences don't "
    "state."
)
SCHEMA = {
    "type": "object",
    "properties": {
        "uses": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "use": {"enum": list(USES)},
                    "quote": {"type": "string"},
                    "note": {"type": "string"},
                },
                "required": ["use", "quote", "note"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["uses"],
    "additionalProperties": False,
}

Decide = Callable[[dict[str, Any]], list[dict[str, Any]]]


def anthropic_decider(model: str, api_key: str | None = None) -> Decide:
    import anthropic

    client = anthropic.Anthropic(api_key=api_key) if api_key else anthropic.Anthropic()

    def decide(payload: dict[str, Any]) -> list[dict[str, Any]]:
        resp = client.messages.create(
            model=model,
            max_tokens=4000,
            system=[{"type": "text", "text": SYSTEM, "cache_control": {"type": "ephemeral"}}],
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": SCHEMA}},
            messages=[{"role": "user", "content": json.dumps(payload, ensure_ascii=False)}],
        )
        if resp.stop_reason != "end_turn":
            raise RuntimeError(f"token use check stopped: {resp.stop_reason}")
        text = next((b.text for b in resp.content if b.type == "text"), "{}")
        return json.loads(text)["uses"]

    return decide


def stated_uses(raw: list[dict[str, Any]], sentences: list[str]) -> dict[str, Any]:
    """Keep only well-formed answers whose quote is one of the site's sentences, word for word."""
    known, quotes, notes = set(sentences), {}, {}
    for u in raw:
        use, quote = u.get("use"), str(u.get("quote") or "").strip()
        if use not in USES or quote not in known or quote in quotes.get(use, []):
            continue
        quotes.setdefault(use, []).append(quote)
        if u.get("note"):
            notes.setdefault(use, str(u["note"])[:120])
    return {"uses": sorted(quotes), "quotes": quotes, "notes": notes}


def _hash(project: Project, sentences: list[str], model: str) -> str:
    blob = json.dumps([PROMPT_VERSION, model, project.name, project.ticker, sentences])
    return hashlib.sha256(blob.encode()).hexdigest()[:16]


def check_all(
    session: Session, decide: Decide, model: str, now: datetime | None = None
) -> dict[str, str]:
    """Record `token.stated_uses` for every listed or discovered project whose site text changed.
    Returns {slug: status}. One project's error doesn't stop the rest."""
    now = now or datetime.now(UTC)
    projects = session.scalars(
        select(Project).where(Project.status.in_(("active", "discovered"))).order_by(Project.slug)
    ).all()
    statuses: dict[str, str] = {}
    for project in projects:
        items = latest_items(session, project.id)
        site, prev = items.get("token.site_text"), items.get("token.stated_uses")
        if site is None:
            continue
        sentences = list(site.value.get("sentences") or [])
        h = _hash(project, sentences, model)
        if prev and prev.value.get("input_hash") == h:
            statuses[project.slug] = "unchanged"
            continue
        try:
            payload = {"project": project.name, "ticker": project.ticker, "sentences": sentences}
            raw = decide(payload) if sentences else []
        except Exception as exc:  # one site failing must not stop the run
            statuses[project.slug] = f"error: {exc}"[:200]
            log(logger, "token use check failed", project=project.slug, error=str(exc)[:200])
            continue
        value = stated_uses(raw, sentences)
        record_evidence(
            session,
            project_id=project.id,
            kind="claim",
            category="token",
            key="token.stated_uses",
            value={
                **value,
                "pages_read": site.value.get("pages_read"),
                "words": site.value.get("words"),
                "input_hash": h,
                "model": model,
            },
            source_url=site.source_url,
            fetched_at=now,
            collector="token_use",
        )
        statuses[project.slug] = f"ok:{len(value['uses'])}"
    session.commit()
    return statuses
