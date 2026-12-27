"""Scheduled jobs (SPEC Phase 6), called by the GitHub Actions workflows through `cli`.

  hourly   market prices for every project, then flags and scores
  raises   only when a raise is live or upcoming: refresh raises from launchpads that allow it,
           market data for those projects, then flags and scores
  daily    seed (so new seed entries appear) -> every evidence collector -> list discovered
           projects that pass (collectors/promote.py) -> what each token is for
           (collectors/token_use.py) -> flags and scores -> AI summaries (both need an API key)
  freshness  fail when the newest evidence is older than a limit (default 48 hours)

A collector that fails for a few projects doesn't fail the job (sites go down, APIs hiccup). A job
fails when a collector errors on more than half of the projects it actually ran for: that's a
systemic problem (expired key, changed API) someone should look at.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from collectors.config import Settings, get_settings
from collectors.http import Http
from collectors.launchpads.base import ListedRaise
from collectors.launchpads.metadao import MetaDAOAdapter
from collectors.logs import log
from collectors.models import Evidence, Launchpad, Project, Raise
from collectors.run import run
from collectors.seed import load_seeds

logger = logging.getLogger("collectors.ops")
ROOT = Path(__file__).resolve().parent.parent
DAILY_COLLECTORS = [
    "liveness",
    "website",
    "github",
    "founders",
    "futarchy",
    "onchain",
    "treasury",
    "governance",
    "traction",
    "news",
    "mentions",
]
SYSTEMIC_ERROR_SHARE = 0.5


def systemic_failures(results: dict[str, dict[str, str]]) -> list[str]:
    """Collectors that errored on more than half of the projects they ran for (skips excluded)."""
    bad = []
    for name, per_project in results.items():
        ran = [s for s in per_project.values() if not s.startswith("skipped")]
        errors = [s for s in ran if s.startswith("error")]
        if ran and len(errors) / len(ran) > SYSTEMIC_ERROR_SHARE:
            bad.append(f"{name}: {len(errors)}/{len(ran)} projects errored, e.g. {errors[0][:160]}")
    return bad


def score_all(session: Session) -> int:
    from collectors.flags.run import compute

    results = compute(session)
    session.commit()
    return len(results)


def hourly(session: Session, http: Http | None = None) -> list[str]:
    """New launchpad tokens first, so they get market data in the same run."""
    from collectors.discovery import discover

    new, failed_sources = discover(session, http=http)
    results = run(session, ["market"], None, http=http)
    n = score_all(session)
    log(logger, "hourly done", scored=n, discovered=new)
    # A lone HTTP 429 from one discovery source (shared-IP rate limit, e.g. GeckoTerminal) is
    # retried next hour; any non-429 error or multiple sources failing still fails the job.
    if len(failed_sources) == 1 and "HTTP 429" in failed_sources[0]:
        log(logger, "discovery source rate-limited", error=failed_sources[0])
        discovery_failures: list[str] = []
    else:
        discovery_failures = [f"discovery {e}" for e in failed_sources]
    return discovery_failures + systemic_failures(results)


def social(session: Session, http: Http | None = None, classify=None) -> list[str]:
    """X: wide feed searches, then each project's account and mentions, then AI triage of new
    posts (when an Anthropic key is set). Does nothing without an XQUIK_API_KEY."""
    from collectors.http import HttpClient
    from collectors.sources.x import TIMEOUT_S as XQUIK_TIMEOUT_S
    from collectors.sources.x import XquikError, scan_feeds

    settings = get_settings()
    if not settings.xquik_api_key:
        log(logger, "social skipped", reason="no XQUIK_API_KEY")
        return []
    http = http or HttpClient(timeout=XQUIK_TIMEOUT_S)
    failures: list[str] = []
    try:
        new, missed = scan_feeds(session, http, settings.xquik_api_key)
        if missed:  # a few failed searches: worth a log line, not a failed job (see scan_feeds)
            log(logger, "some x searches failed", count=len(missed), example=missed[0][:300])
    except XquikError as exc:
        session.rollback()
        failures.append(f"x feeds: {exc}")
        new = None
    labelled = 0
    if classify is None and settings.anthropic_api_key:
        from collectors.ai.triage import anthropic_classifier
        from collectors.review import training_examples

        classify = anthropic_classifier(
            settings.triage_model, settings.anthropic_api_key, training_examples(session)
        )
    if classify is not None:
        from collectors.ai.triage import triage_posts

        try:
            labelled = triage_posts(
                session, classify, settings.triage_model, settings.triage_max_per_run
            )
        except Exception as exc:
            session.rollback()
            failures.append(f"triage: {type(exc).__name__}: {exc}"[:300])
    # after triage, so feed posts it links to a project count in that project's stats now; skipped
    # when the feed search failed, since every project search would fail the same way
    results = run(session, ["x"], None, http=http) if new is not None else {}
    # news feeds only carry their newest items, so they are read here too, not just daily
    results |= run(session, ["mentions"], None, http=http)
    from collectors.leads import build_leads

    leads = build_leads(session)
    score_all(session)
    log(logger, "social done", feed_posts=new, triaged=labelled, leads=leads)
    return failures + systemic_failures(results)


def active_raise_project_ids(session: Session) -> list[int]:
    return list(
        session.scalars(
            select(Raise.project_id).where(Raise.status.in_(("live", "upcoming"))).distinct()
        ).all()
    )


def upsert_raises(session: Session, raises: list[ListedRaise]) -> int:
    """Write launchpad-reported raises. Keyed on project + launchpad + window."""
    n = 0
    for r in raises:
        project = session.scalar(select(Project).where(Project.slug == r.project_slug))
        launchpad = session.scalar(select(Launchpad).where(Launchpad.slug == r.launchpad))
        if project is None or launchpad is None:
            continue
        row = session.scalar(
            select(Raise).where(
                Raise.project_id == project.id,
                Raise.launchpad_id == launchpad.id,
                Raise.starts_at.is_(r.starts_at)
                if r.starts_at is None
                else Raise.starts_at == r.starts_at,
                Raise.ends_at.is_(r.ends_at) if r.ends_at is None else Raise.ends_at == r.ends_at,
            )
        ) or Raise(
            project_id=project.id,
            launchpad_id=launchpad.id,
            starts_at=r.starts_at,
            ends_at=r.ends_at,
        )
        row.status, row.cap_usd, row.min_usd = r.status, r.cap_usd, r.min_usd
        row.committed_usd, row.participants = r.committed_usd, r.participants
        row.oversubscription_x = r.oversubscription_x
        row.source_url, row.fetched_at = r.source_url, datetime.now(UTC)
        session.add(row)
        n += 1
    session.flush()
    return n


def allowed_adapters(session: Session, settings: Settings) -> list:
    """Adapters whose launchpad allows automated access. Star stays off (see README Decisions)."""
    rows = session.execute(
        select(Project.mint_address, Project.slug)
        .join(Launchpad)
        .where(Launchpad.slug == "metadao", Project.mint_address.is_not(None))
    ).all()
    adapters: list = [MetaDAOAdapter({m: s for m, s in rows})]
    if settings.star_live_fetch:
        from collectors.launchpads.star import StarAdapter

        adapters.append(StarAdapter())
    return adapters


def raises(
    session: Session, settings: Settings | None = None, http: Http | None = None
) -> tuple[bool, list[str]]:
    """Returns (ran, systemic failures). Does nothing unless a raise is live or upcoming."""
    settings = settings or get_settings()
    for adapter in allowed_adapters(session, settings):
        try:
            upsert_raises(session, adapter.list_raises())
        except Exception as exc:  # a launchpad outage shouldn't stop the others
            logger.error(
                "raises adapter failed",
                extra={"fields": {"adapter": adapter.slug, "error": str(exc)}},
            )
    session.commit()
    ids = active_raise_project_ids(session)
    if not ids:
        log(logger, "no live or upcoming raises; nothing to do")
        return False, []
    slugs = list(session.scalars(select(Project.slug).where(Project.id.in_(ids))).all())
    results = run(session, ["market"], slugs, http=http)
    score_all(session)
    log(logger, "raises refreshed", projects=len(slugs))
    return True, systemic_failures(results)


def daily(
    session: Session,
    settings: Settings | None = None,
    *,
    summaries: bool = True,
    http: Http | None = None,
    seeds_dir: Path | None = None,
) -> list[str]:
    settings = settings or get_settings()
    seeds = seeds_dir or ROOT / "seeds"
    load_seeds(session, seeds / "projects.yaml", seeds / "star_test_cases.yaml")
    session.commit()
    results = run(session, DAILY_COLLECTORS, None, http=http, settings=settings)
    failures = systemic_failures(results)
    from collectors.promote import promote

    listed = promote(session)  # before scoring, so new listings get flags and summaries this run
    from collectors.category import classify
    from collectors.seed import editor_categories

    relabelled = classify(
        session, editor_categories(seeds / "projects.yaml", seeds / "star_test_cases.yaml")
    )
    log(logger, "categories", changed=relabelled)
    if settings.anthropic_api_key:
        from collectors.token_use import anthropic_decider, check_all

        model = settings.triage_model  # reading a few sentences is simple work
        uses = check_all(session, anthropic_decider(model, settings.anthropic_api_key), model)
        log(logger, "token uses", errors=[s for s, v in uses.items() if v.startswith("error")])
    n = score_all(session)
    log(logger, "daily collectors and scoring done", scored=n, listed=listed)
    if summaries and settings.anthropic_api_key:
        from collectors.ai.summarize import AnthropicLLM, summarize

        llm = AnthropicLLM(
            model=settings.llm_model, effort=settings.llm_effort, api_key=settings.anthropic_api_key
        )
        statuses = summarize(session, llm)
        errors = [s for s in statuses.values() if s.startswith("error")]
        if statuses and len(errors) / len(statuses) > SYSTEMIC_ERROR_SHARE:
            failures.append(
                f"summaries: {len(errors)}/{len(statuses)} errored, e.g. {errors[0][:160]}"
            )
    elif summaries:
        log(logger, "summaries skipped: no ANTHROPIC_API_KEY configured")
    return failures


def freshness(
    session: Session, max_age_hours: float = 48, now: datetime | None = None
) -> tuple[bool, str]:
    """(fresh, message). Stale when the newest evidence check is older than max_age_hours."""
    now = now or datetime.now(UTC)
    latest = session.scalar(select(func.max(Evidence.last_checked_at)))
    if latest is None:
        return False, "no evidence in the database"
    latest = latest if latest.tzinfo else latest.replace(tzinfo=UTC)
    age = (now - latest).total_seconds() / 3600
    msg = f"newest evidence checked {age:.1f} hours ago (limit {max_age_hours:g})"
    return age <= max_age_hours, msg
