"""Utility or other: which listed projects the evidence shows to be crypto utility projects.

Solana's request starts with utility projects, so Discover shows them first. An editor's category in
seeds/projects.yaml always wins. Every other project is labelled by this rule after each daily run:

  utility = something people can use (checked) AND something built (checked)

  - something people can use: an app URL that answers, an App Store or Google Play listing linked
    from the project's own site, or a protocol DefiLlama tracks
  - something built: a public non-fork GitHub repo, or a protocol DefiLlama tracks (DefiLlama lists
    only onchain programs)

Anything else is "other", which means "not shown to be utility yet", never "not utility". The result
is stored as evidence (`product.category`) so the site can say why, with a source and a date.
"""

from __future__ import annotations

import logging
from collections.abc import Collection
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from collectors.evidence import record_evidence
from collectors.flags.view import Item, latest_items
from collectors.logs import log
from collectors.models import Project

logger = logging.getLogger("collectors.category")
RULE_VERSION = "2026-12-12"


def _has(items: dict[str, Item], prefix: str, test=lambda v: True) -> list[str]:
    return sorted(k for k, i in items.items() if k.startswith(prefix) and test(i.value))


def basis(items: dict[str, Item]) -> dict[str, list[str]]:
    """The evidence keys behind each half of the rule (empty list = not shown)."""
    defillama = _has(items, "traction.defillama_tvl:") + _has(items, "traction.defillama_revenue:")
    usable = (
        _has(items, "product.site:app", lambda v: bool(v.get("up")))
        + _has(items, "product.app_links:", lambda v: bool(v.get("apple") or v.get("google")))
        + _has(items, "traction.app_store:", lambda v: bool(v.get("found")))
        + defillama
    )
    built = (
        _has(items, "code.repo:", lambda v: bool(v.get("exists")) and not v.get("fork"))
        + _has(
            items,
            "code.github_owner:",
            lambda v: bool(v.get("exists")) and int(v.get("non_fork") or 0) > 0,
        )
        + _has(items, "code.summary", lambda v: int(v.get("non_fork_repos") or 0) > 0)
        + defillama
    )
    return {"usable": sorted(set(usable)), "built": sorted(set(built))}


def decide(items: dict[str, Item]) -> tuple[str, dict[str, Any]]:
    b = basis(items)
    category = "utility" if b["usable"] and b["built"] else "other"
    return category, {"category": category, **b, "rule_version": RULE_VERSION}


def classify(
    session: Session, editor_slugs: Collection[str], now: datetime | None = None
) -> dict[str, str]:
    """Label every listed or discovered project an editor hasn't. Returns {slug: category} for the
    projects whose category changed."""
    now = now or datetime.now(UTC)
    projects = session.scalars(
        select(Project).where(Project.status.in_(("active", "discovered"))).order_by(Project.slug)
    ).all()
    changed: dict[str, str] = {}
    for project in projects:
        if project.slug in editor_slugs:
            continue
        category, value = decide(latest_items(session, project.id))
        record_evidence(
            session,
            project_id=project.id,
            kind="check",
            category="product",
            key="product.category",
            value=value,
            # the rule reads the project's own evidence; its page lists every item it used
            source_url=project.website_url or f"https://upncoming.xyz/p/{project.slug}#evidence",
            fetched_at=now,
            collector="category",
        )
        if project.category != category:
            changed[project.slug] = category
            log(logger, "category", project=project.slug, was=project.category, now=category)
            project.category = category
    session.commit()
    return changed
