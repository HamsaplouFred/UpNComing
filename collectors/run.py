"""Run collectors over projects with per-project fault isolation and one log line each."""

from __future__ import annotations

import logging
from collections.abc import Sequence

from sqlalchemy import select
from sqlalchemy.exc import PendingRollbackError
from sqlalchemy.orm import Session

from collectors.config import Settings, get_settings
from collectors.http import Http, HttpClient
from collectors.models import Project
from collectors.sources.base import Collector, Context, Skip

logger = logging.getLogger("collectors.run")


def registry() -> dict[str, Collector]:
    """Collectors in the order `run all` uses: liveness first (it finds GitHub and app links),
    then GitHub before founders (founders read contributor lists)."""
    from collectors.sources.archive import MentionsArchiveCollector
    from collectors.sources.defillama import TractionCollector
    from collectors.sources.founders import FoundersCollector
    from collectors.sources.futarchy import FutarchyCollector
    from collectors.sources.github import GitHubCollector
    from collectors.sources.governance import GovernanceCollector
    from collectors.sources.liveness import LivenessCollector
    from collectors.sources.market import MarketCollector
    from collectors.sources.mentions import MentionsCollector
    from collectors.sources.news import NewsCollector
    from collectors.sources.onchain import OnchainCollector
    from collectors.sources.treasury import TreasuryCollector
    from collectors.sources.website import WebsiteCollector
    from collectors.sources.x import XCollector

    items: list[Collector] = [
        LivenessCollector(),
        WebsiteCollector(),
        GitHubCollector(),
        FoundersCollector(),
        FutarchyCollector(),  # before onchain: it labels DAO treasuries the mint check reads
        OnchainCollector(),
        MarketCollector(),
        TreasuryCollector(),
        GovernanceCollector(),
        TractionCollector(),
        NewsCollector(),
        MentionsCollector(),
        MentionsArchiveCollector(),  # one-off back history; not in the daily list
        XCollector(),
    ]
    return {c.name: c for c in items}


def run(
    session: Session,
    collector_names: Sequence[str],
    project_slugs: Sequence[str] | None = None,
    http: Http | None = None,
    settings: Settings | None = None,
) -> dict[str, dict[str, str]]:
    """Returns {collector: {project_slug: "ok:<new rows>" | "skipped:<why>" | "error:<msg>"}}."""
    reg = registry()
    every = [n for n in reg if n != "mentions-archive"]  # the archive pass is run by name only
    names = every if list(collector_names) == ["all"] else list(collector_names)
    unknown = [n for n in names if n not in reg]
    if unknown:
        raise ValueError(f"unknown collectors: {unknown}; choose from {list(reg)}")

    q = select(Project).where(Project.status.in_(("active", "discovered"))).order_by(Project.slug)
    if project_slugs:
        q = q.where(Project.slug.in_(project_slugs))
    projects = session.scalars(q).all()
    if project_slugs and len(projects) != len(set(project_slugs)):
        missing = sorted(set(project_slugs) - {p.slug for p in projects})
        raise ValueError(f"unknown or inactive projects: {missing}")

    http = http or HttpClient()
    settings = settings or get_settings()
    results: dict[str, dict[str, str]] = {}
    for name in names:
        collector = reg[name]
        results[name] = {}
        try:
            collector.prepare(
                Context(session=session, http=http, settings=settings), list(projects)
            )
        except Exception as exc:
            status = f"error:prepare: {type(exc).__name__}: {exc}"[:300]
            for project in projects:
                results[name][project.slug] = status
            logger.error("prepare failed", extra={"fields": {"collector": name, "status": status}})
            continue
        for project in projects:
            ctx = Context(session=session, http=http, settings=settings)
            try:
                with session.begin_nested():
                    collector.collect(ctx, project)
                status = f"ok:{ctx.new_rows}"
            except Skip as why:
                status = f"skipped:{why}"
            except Exception as exc:  # one project's failure never stops the run
                status = f"error:{type(exc).__name__}: {exc}"[:300]
            try:
                session.commit()
            except PendingRollbackError as exc:  # the DB connection dropped: reset and go on
                session.rollback()
                status = f"error:{type(exc).__name__}: {exc}"[:300]
            results[name][project.slug] = status
            level = logging.ERROR if status.startswith("error") else logging.INFO
            logger.log(
                level,
                "collected",
                extra={"fields": {"collector": name, "project": project.slug, "status": status}},
            )
    return results
