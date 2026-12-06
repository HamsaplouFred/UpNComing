"""2g. Governance: proposals and outcomes -> `proposals`, with budget changes, buybacks and
liquidations recorded as evidence.

Source today: editor-entered decisions in `seeds/editorial.yaml` (each with a source URL).
MetaDAO futarchy proposals are read onchain by `futarchy.py`. Not yet: Star proposals (no
documented source), noted in README "Decisions".
"""

from __future__ import annotations

from datetime import UTC, datetime

from sqlalchemy import select

from collectors.editorial import editorial
from collectors.models import Project, Proposal
from collectors.sources.base import Collector, Context, Skip

NAME = "governance"


def describe(effect) -> str | None:
    if effect is None:
        return None
    if effect.type == "budget_change":

        def usd(x):
            return f"${x:,.0f}" if x is not None else "an unknown amount"

        return f"Monthly budget changed from {usd(effect.from_usd)} to {usd(effect.to_usd)}"
    return effect.type.replace("_", " ").capitalize()


class GovernanceCollector(Collector):
    name = NAME

    def collect(self, ctx: Context, project: Project) -> None:
        entries = editorial().for_project("proposals", project.slug)
        if not entries:
            raise Skip("no recorded proposals")
        for e in entries:
            decided = (
                datetime(e.decided_at.year, e.decided_at.month, e.decided_at.day, tzinfo=UTC)
                if e.decided_at
                else None
            )
            row = ctx.session.scalar(
                select(Proposal).where(
                    Proposal.project_id == project.id, Proposal.external_id == e.external_id
                )
            ) or Proposal(project_id=project.id, external_id=e.external_id)
            row.title, row.summary, row.outcome = e.title, e.summary, e.outcome
            row.decided_at, row.volume_usd, row.traders = decided, e.volume_usd, e.traders
            row.source_url = str(e.source_url)
            ctx.session.add(row)
            ctx.record(
                project,
                kind="check",
                category="treasury",
                key=f"treasury.proposal:{e.external_id}",
                value={
                    "title": e.title,
                    "outcome": e.outcome,
                    "decided_at": e.decided_at.isoformat() if e.decided_at else None,
                    "effect": e.effect.model_dump() if e.effect else None,
                    "description": describe(e.effect),
                    "source_url": str(e.source_url),
                },
                source_url=str(e.source_url),
                collector=NAME,
            )
