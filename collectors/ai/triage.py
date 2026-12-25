"""Sort X posts with Claude: what each post is about, how its author feels, which projects and
tickers it names, and whether it carries news an investor would want (a "signal").

Only untriaged posts are sent, BATCH at a time with strict JSON output, newest first, at most
`limit` per run. Feed posts that match no tracked project are sent only when they have some reach
(followers or engagement), so spam doesn't cost money. After triage, a feed post that names a
tracked project's name or ticker is linked to it. Labels describe what people say, never a
judgement of the project.
"""

from __future__ import annotations

import json
import logging
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from collectors.ai.summarize import FALLBACK_MODELS
from collectors.models import Post, Project

logger = logging.getLogger("collectors.ai.triage")
BATCH = 40
SENTIMENTS = ("positive", "negative", "neutral", "mixed")
TOPICS = (
    "upcoming_raise", "live_raise", "launch", "product", "partnership", "funding", "team",
    "token", "governance", "security", "scam_claim", "price_talk", "other",
)  # fmt: skip
MIN_FOLLOWERS = 200  # feed posts below both bars are skipped as likely noise
MIN_ENGAGEMENT = 3
# older unsorted posts are skipped: sorting them costs money and nobody reads them
MAX_AGE = timedelta(days=2)
SYSTEM = (
    "You sort social media posts about early-stage crypto projects and token raises (MetaDAO, "
    "Star and other Solana launches) for investors researching them. For each post return:\n"
    "- topic: upcoming_raise (a raise, ICO or sale not open yet), live_raise, launch (token or "
    "product going live), product (shipping, usage, metrics), partnership, funding (VC or "
    "follow-on money), team (hires, departures, who is behind it), token (unlocks, supply, "
    "listings, buybacks), governance (proposals, votes, budgets), security (exploits, audits, "
    "bugs), scam_claim (accusations of a rug or scam), price_talk (price, charts, shilling), "
    "or other.\n"
    "- sentiment: how the author feels about the project(s) the post is about: positive, "
    "negative, mixed or neutral (news, questions, no view).\n"
    "- projects: names of crypto projects or onchain startups the post is about, as written; "
    "tickers: their $TICKERs without the $. Leave out general coins like SOL, BTC, ETH, USDC, "
    "exchanges (Binance, Coinbase, OKX), and companies that aren't crypto projects (banks, "
    "retailers, airlines, stock-market listings).\n"
    "- signal: true only if an investor in or considering these projects would want to know "
    "this (new raise, launch date, real usage numbers, funding, team change, exploit, scam "
    "claim with specifics, governance decision). Price talk, memes and generic hype are false.\n"
    "- note: one short factual line saying what the post reports, or empty.\n"
    "The `tracked` field names the project we linked the post to, if any."
)
SCHEMA = {
    "type": "object",
    "properties": {
        "posts": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "integer"},
                    "topic": {"enum": list(TOPICS)},
                    "sentiment": {"enum": list(SENTIMENTS)},
                    "projects": {"type": "array", "items": {"type": "string"}},
                    "tickers": {"type": "array", "items": {"type": "string"}},
                    "signal": {"type": "boolean"},
                    "note": {"type": "string"},
                },
                "required": ["id", "topic", "sentiment", "projects", "tickers", "signal", "note"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["posts"],
    "additionalProperties": False,
}

Classify = Callable[[list[dict[str, Any]]], dict[int, dict[str, Any]]]


def system_blocks(examples: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    """The instructions, plus the editor's corrections (collectors/review.py) as worked examples.
    The last block is cached: it only changes when the editor fixes another post."""
    blocks: list[dict[str, Any]] = [{"type": "text", "text": SYSTEM}]
    if examples:
        blocks.append(
            {
                "type": "text",
                "text": "An editor checked earlier posts and corrected these. Sort similar posts "
                "the same way; editor_note says why when given:\n"
                + "\n".join(json.dumps(e, ensure_ascii=False) for e in examples),
            }
        )
    blocks[-1]["cache_control"] = {"type": "ephemeral"}
    return blocks


def anthropic_classifier(
    model: str, api_key: str | None = None, examples: list[dict[str, Any]] | None = None
) -> Classify:
    import anthropic

    client = anthropic.Anthropic(api_key=api_key) if api_key else anthropic.Anthropic()
    system = system_blocks(examples)

    def classify(items: list[dict[str, Any]]) -> dict[int, dict[str, Any]]:
        kwargs: dict[str, Any] = {
            "model": model,
            "max_tokens": 16000,
            "system": system,
            "output_config": {"effort": "low", "format": {"type": "json_schema", "schema": SCHEMA}},
            "messages": [{"role": "user", "content": json.dumps(items, ensure_ascii=False)}],
        }
        if model in FALLBACK_MODELS:
            resp = client.beta.messages.create(
                betas=["server-side-fallback-2026-07-01"], fallbacks="default", **kwargs
            )
        else:
            resp = client.messages.create(**kwargs)
        if resp.stop_reason != "end_turn":
            raise RuntimeError(f"triage batch stopped: {resp.stop_reason}")
        text = next((b.text for b in resp.content if b.type == "text"), "{}")
        return {x["id"]: x for x in json.loads(text)["posts"]}

    return classify


def _apply(post: Post, label: dict[str, Any], model: str) -> bool:
    if label.get("topic") not in TOPICS or label.get("sentiment") not in SENTIMENTS:
        return False
    post.topic, post.sentiment, post.sentiment_model = label["topic"], label["sentiment"], model
    post.signal = bool(label.get("signal"))
    post.note = (label.get("note") or "")[:280] or None
    post.mentions = {
        "projects": [str(p)[:80] for p in label.get("projects") or []][:10],
        "tickers": [str(t).lstrip("$").upper()[:16] for t in label.get("tickers") or []][:10],
    }
    return True


def link_by_mentions(session: Session, posts: list[Post]) -> int:
    """Link unlinked posts whose triaged names or tickers match exactly one tracked project."""
    projects = session.scalars(select(Project)).all()
    by_ticker: dict[str, set[int]] = {}
    by_name: dict[str, set[int]] = {}
    for p in projects:
        if p.ticker and len(p.ticker) >= 3:
            by_ticker.setdefault(p.ticker.upper(), set()).add(p.id)
        by_name.setdefault(p.name.lower(), set()).add(p.id)
    linked = 0
    for post in posts:
        if post.project_id is not None or not post.mentions:
            continue
        ids: set[int] = set()
        for t in post.mentions.get("tickers", []):
            ids |= by_ticker.get(t.upper(), set())
        for n in post.mentions.get("projects", []):
            ids |= by_name.get(n.lower(), set())
        if len(ids) == 1:
            post.project_id = ids.pop()
            linked += 1
    return linked


def triage_posts(
    session: Session, classify: Classify, model: str, limit: int, now: datetime | None = None
) -> int:
    """Triage up to `limit` posts from the last MAX_AGE, newest first. Returns how many."""
    now = now or datetime.now(UTC)
    rows = session.execute(
        select(Post, Project.name)
        .outerjoin(Project, Project.id == Post.project_id)
        .where(Post.topic.is_(None))
        .where(Post.posted_at >= now - MAX_AGE)
        .where(
            or_(
                Post.project_id.is_not(None),
                Post.author_followers >= MIN_FOLLOWERS,
                (Post.likes + Post.reposts + Post.replies + Post.quotes) >= MIN_ENGAGEMENT,
            )
        )
        .order_by(Post.posted_at.desc())
        .limit(limit)
    ).all()
    done = 0
    for i in range(0, len(rows), BATCH):
        batch = rows[i : i + BATCH]
        items = [
            {"id": p.id, "tracked": name, "author": p.author_handle, "post": p.text[:1000]}
            for p, name in batch
        ]
        labels = classify(items)
        triaged = [p for p, _ in batch if p.id in labels and _apply(p, labels[p.id], model)]
        done += len(triaged)
        link_by_mentions(session, triaged)
        session.commit()
    return done
