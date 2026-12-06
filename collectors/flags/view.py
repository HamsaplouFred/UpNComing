"""A read-only view of one project's evidence: the latest value per key, plus a few facts the rules
need from other tables. Rules and scoring only ever read through this, so they're pure functions
that are easy to test."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from collectors.models import Evidence, KnownAccount, Project, Raise


@dataclass(frozen=True)
class Item:
    id: int
    key: str
    kind: str
    category: str
    value: dict[str, Any]
    source_url: str
    checked: datetime


@dataclass(frozen=True)
class Peer:
    slug: str
    ticker: str | None
    deployer: str | None  # onchain-checked deployer if known, else the launchpad's claim
    deployer_evidence_id: int | None = None


@dataclass
class View:
    slug: str
    ticker: str | None
    launch_date: Any
    now: datetime
    items: dict[str, Item] = field(default_factory=dict)
    raised_usd: float | None = None
    deployer: str | None = None
    deployer_evidence_id: int | None = None
    peers: list[Peer] = field(default_factory=list)
    # Treasury/multisig addresses on file (known_accounts); empty = nothing to compare with.
    treasury_accounts: list[str] = field(default_factory=list)

    def get(self, key: str) -> Item | None:
        return self.items.get(key)

    def prefix(self, prefix: str) -> list[Item]:
        return [i for k, i in sorted(self.items.items()) if k.startswith(prefix)]


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def latest_items(session: Session, project_id: int) -> dict[str, Item]:
    rows = session.scalars(
        select(Evidence)
        .where(Evidence.project_id == project_id)
        .order_by(Evidence.last_checked_at, Evidence.id)
    ).all()
    out: dict[str, Item] = {}
    for r in rows:
        out[r.key] = Item(
            r.id, r.key, r.kind, r.category, r.value_json, r.source_url, _aware(r.last_checked_at)
        )
    return out


def deployer_of(items: dict[str, Item]) -> tuple[str | None, int | None]:
    """(address, evidence id): the onchain-checked deployer, else the launchpad's claim."""
    for key in ("token.deployer", "token.deployer_claim"):
        item = items.get(key)
        if item and item.value.get("address"):
            return item.value["address"], item.id
    return None, None


def build_views(
    session: Session, projects: list[Project], now: datetime | None = None
) -> list[View]:
    """Views for `projects`, each with every other tracked project as a peer (for ticker checks)."""
    now = now or datetime.now(UTC)
    all_projects = session.scalars(select(Project)).all()
    items_by_id = {p.id: latest_items(session, p.id) for p in all_projects}
    peers = {p.id: Peer(p.slug, p.ticker, *deployer_of(items_by_id[p.id])) for p in all_projects}
    raised = dict(
        session.execute(
            select(Raise.project_id, func.sum(Raise.raised_usd)).group_by(Raise.project_id)
        ).all()
    )
    treasuries: dict[int, list[str]] = {}
    for a in session.scalars(
        select(KnownAccount).where(KnownAccount.label.in_(("treasury", "multisig")))
    ):
        treasuries.setdefault(a.project_id, []).append(a.address)
    views = []
    for p in projects:
        views.append(
            View(
                slug=p.slug,
                ticker=p.ticker,
                launch_date=p.launch_date,
                now=now,
                items=items_by_id[p.id],
                raised_usd=raised.get(p.id),
                deployer=peers[p.id].deployer,
                deployer_evidence_id=peers[p.id].deployer_evidence_id,
                peers=[peer for pid, peer in peers.items() if pid != p.id],
                treasury_accounts=sorted(treasuries.get(p.id, [])),
            )
        )
    return views
