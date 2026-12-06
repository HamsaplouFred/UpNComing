"""Leads: projects and tickers people keep posting about that we don't track yet.

Built from triaged X posts (collectors/ai/triage.py) in the last LEAD_WINDOW that aren't linked to a
tracked project. Posts are grouped by the ticker they name, or by the project name when there is
no ticker. A group becomes a lead when MIN_ACCOUNTS different accounts post about it, or when any
post about it is a signal (a raise, launch, funding...). The table is rebuilt on every run.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from collectors.models import Lead, Post, Project

LEAD_WINDOW = timedelta(days=14)
MIN_ACCOUNTS = 2
ROUNDUP = 3  # a news post naming more projects than this is a roundup: it can't make a lead alone
# Launchpads, chains, big exchanges or the market itself: not a project to research.
IGNORE = {
    "metadao", "meta", "star", "star.fun", "solana", "sol", "btc", "bitcoin", "eth", "ethereum",
    "usdc", "usdt", "jup", "jupiter", "raydium", "meteora", "pump.fun", "pump", "x", "twitter",
    "binance", "coinbase", "okx", "bybit", "bingx", "kraken", "bitget", "kucoin", "robinhood",
}  # fmt: skip


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def _keys(post: Post) -> list[tuple[str, str]]:
    """(group key, label) for each project the post names."""
    m = post.mentions or {}
    tickers = [t.upper() for t in m.get("tickers", []) if t.lower() not in IGNORE]
    names = [n for n in m.get("projects", []) if n.lower() not in IGNORE]
    if tickers:
        return [(f"${t}", f"${t}") for t in tickers]
    return [(f"name:{n.lower()}", n) for n in names]


def build_leads(session: Session, now: datetime | None = None) -> int:
    """Rebuild the leads table. Returns the number of leads."""
    now = now or datetime.now(UTC)
    tracked = {
        k
        for p in session.scalars(select(Project)).all()
        for k in ((f"${p.ticker.upper()}" if p.ticker else None), f"name:{p.name.lower()}")
        if k
    }
    posts = session.scalars(
        select(Post).where(
            Post.project_id.is_(None),
            Post.topic.is_not(None),
            Post.posted_at >= now - LEAD_WINDOW,
        )
    ).all()
    groups: dict[str, dict[str, Any]] = {}
    for post in posts:
        for key, label in _keys(post):
            if key in tracked:
                continue
            g = groups.setdefault(key, {"label": label, "posts": [], "names": set()})
            g["posts"].append(post)
            g["names"].update((post.mentions or {}).get("projects", []))

    session.execute(delete(Lead))
    n = 0
    for key, g in groups.items():
        ps: list[Post] = g["posts"]
        accounts = {p.author_handle.lower() for p in ps}
        signals = [p for p in ps if p.signal and len(_keys(p)) <= ROUNDUP]
        if len(accounts) < MIN_ACCOUNTS and not signals:
            continue
        topics: dict[str, int] = {}
        for p in ps:
            topics[p.topic or "other"] = topics.get(p.topic or "other", 0) + 1

        def reach(p: Post) -> tuple[bool, int]:
            return (bool(p.signal), p.author_followers or 0)

        examples = [
            {"url": p.url, "author": p.author_handle, "followers": p.author_followers,
             "topic": p.topic, "note": p.note or p.text[:200],
             "posted_at": _aware(p.posted_at).isoformat()}
            for p in sorted(ps, key=reach, reverse=True)[:5]
        ]  # fmt: skip
        session.add(
            Lead(
                key=key[:96],
                label=g["label"][:128],
                names=sorted(g["names"])[:10],
                tickers=[key[1:]] if key.startswith("$") else [],
                posts=len(ps),
                accounts=len(accounts),
                signals=len(signals),
                max_followers=max((p.author_followers or 0 for p in ps), default=None),
                topics=topics,
                examples=examples,
                first_seen=min(_aware(p.posted_at) for p in ps),
                last_seen=max(_aware(p.posted_at) for p in ps),
                updated_at=now,
            )
        )
        n += 1
    session.commit()
    return n
