"""Command line: python -m collectors.cli <command>.

migrate                                     create/upgrade the schema (alembic upgrade head)
seed [--projects P] [--star S]              load the curated seed files
backfill <evidence.json>                    import a research pass as evidence rows
run <collector ...|all> (--project SLUG ... | --all)   run evidence collectors
score (--project SLUG ... | --all)          compute flags + v2 coverage, print the ranking
summarize (--project SLUG ... | --all) [--force]   AI evidence summaries (needs an API key)
hourly                                      discover new projects, market data, flags, scores
discover                                    add launchpad tokens not yet in the database
social                                      X feeds, mentions, sentiment (needs XQUIK_API_KEY)
review [--port N] [--no-open]               local page: check and fix how X posts were sorted
raises                                      only if a raise is live/upcoming: refresh it
daily [--no-summaries]                      seed, all collectors, scores, summaries
freshness [--max-age-hours N]               exit 1 if the newest evidence is too old
adapter <metadao|star> [--fixture F]        list what an adapter sees (fixture = offline JSON)
fund sync                                   record buys through our swap (FUND_FEE_TOKEN_ACCOUNTS)
fund plan [--out F]                         3-day fund buys + weekly payouts as JSON (FUND_WALLET)
fund record <plan.json>                     store a round's payouts once you have sent them
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
from datetime import UTC, datetime
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import select

from collectors.backfill import run_backfill
from collectors.config import get_settings
from collectors.db import make_engine, session_scope, sqlalchemy_url
from collectors.launchpads.metadao import MetaDAOAdapter
from collectors.launchpads.star import StarAdapter
from collectors.logs import RUN_ID, log, setup_logging
from collectors.models import Launchpad, Project
from collectors.seed import load_seeds

ROOT = Path(__file__).resolve().parent.parent
logger = logging.getLogger("collectors.cli")


def migrate(database_url: str | None = None) -> None:
    cfg = Config(str(ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(ROOT / "migrations"))
    url = sqlalchemy_url(database_url or get_settings().database_url)
    # Alembic's config is a ConfigParser: escape % (URL-encoded passwords).
    cfg.set_main_option("sqlalchemy.url", url.replace("%", "%%"))
    cfg.attributes["configure_logger"] = False
    command.upgrade(cfg, "head")


def _fixture_fetcher(path: Path):
    data = json.loads(path.read_text())
    return lambda _url: data


def main(argv: list[str] | None = None) -> int:
    setup_logging()
    parser = argparse.ArgumentParser(prog="collectors.cli")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("migrate")
    p_seed = sub.add_parser("seed")
    p_seed.add_argument("--projects", type=Path, default=ROOT / "seeds/projects.yaml")
    p_seed.add_argument("--star", type=Path, default=ROOT / "seeds/star_test_cases.yaml")
    p_back = sub.add_parser("backfill")
    p_back.add_argument("path", type=Path)
    p_ad = sub.add_parser("adapter")
    p_ad.add_argument("launchpad", choices=["metadao", "star"])
    p_ad.add_argument("--fixture", type=Path)
    p_run = sub.add_parser("run")
    p_run.add_argument("collectors", nargs="+", help="collector names, or 'all'")
    target = p_run.add_mutually_exclusive_group(required=True)
    target.add_argument("--project", nargs="+", dest="projects")
    target.add_argument("--all", action="store_true")
    sub.add_parser("hourly")
    sub.add_parser("discover")
    p_fund = sub.add_parser("fund")
    p_fund.add_argument("action", choices=["sync", "plan", "record"])
    p_fund.add_argument("plan_file", nargs="?", type=Path)
    p_fund.add_argument("--out", type=Path)
    sub.add_parser("social")
    p_review = sub.add_parser("review")
    p_review.add_argument("--port", type=int, default=8765)
    p_review.add_argument("--no-open", action="store_true")
    sub.add_parser("raises")
    p_daily = sub.add_parser("daily")
    p_daily.add_argument("--no-summaries", action="store_true")
    p_fresh = sub.add_parser("freshness")
    p_fresh.add_argument("--max-age-hours", type=float, default=48)
    p_sum = sub.add_parser("summarize")
    sumtarget = p_sum.add_mutually_exclusive_group(required=True)
    sumtarget.add_argument("--project", nargs="+", dest="projects")
    sumtarget.add_argument("--all", action="store_true")
    p_sum.add_argument(
        "--force", action="store_true", help="regenerate even if evidence is unchanged"
    )
    p_score = sub.add_parser("score")
    starget = p_score.add_mutually_exclusive_group(required=True)
    starget.add_argument("--project", nargs="+", dest="projects")
    starget.add_argument("--all", action="store_true")
    args = parser.parse_args(argv)

    if args.cmd == "migrate":
        migrate()
        log(logger, "migrated", run_id=RUN_ID)
        return 0

    engine = make_engine()
    if args.cmd == "seed":
        with session_scope(engine) as s:
            n = load_seeds(s, args.projects, args.star)
        log(logger, "seed complete", projects=n)
        return 0

    if args.cmd == "backfill":
        with session_scope(engine) as s:
            results = run_backfill(s, args.path)
        failed = sorted(k for k, v in results.items() if v < 0)
        log(
            logger,
            "backfill complete",
            projects=len(results),
            new_evidence=sum(v for v in results.values() if v > 0),
            failed=failed,
        )
        return 1 if failed else 0

    if args.cmd == "run":
        from collectors.run import run

        with session_scope(engine) as s:
            results = run(s, args.collectors, None if args.all else args.projects)
        counts: dict[str, int] = {}
        for per_project in results.values():
            for status in per_project.values():
                kind = status.split(":", 1)[0]
                counts[kind] = counts.get(kind, 0) + 1
        log(logger, "run complete", collectors=list(results), **counts)
        return 1 if counts.get("error") else 0

    if args.cmd == "review":
        from collectors.review_server import serve

        serve(engine, args.port, open_browser=not args.no_open)
        return 0

    if args.cmd == "fund":
        from collectors import fund
        from collectors.http import HttpClient
        from collectors.sources.solana import Rpc, rpc_url

        settings = get_settings()
        http = HttpClient()
        rpc = Rpc(http, rpc_url(settings) or "https://api.mainnet-beta.solana.com")
        with session_scope(engine) as s:
            if args.action == "sync":
                log(logger, "fund sync complete", new=fund.sync_swaps(s, http, rpc, settings))
            elif args.action == "plan":
                text = json.dumps(fund.plan_round(s, http, rpc, settings), indent=2)
                if args.out:
                    args.out.write_text(text)
                print(text)
            else:
                if not args.plan_file:
                    parser.error("fund record needs the plan file you sent payouts from")
                n = fund.record_round(s, json.loads(args.plan_file.read_text()))
                log(logger, "fund round recorded", payouts=n)
        return 0

    if args.cmd == "discover":
        from collectors.discovery import discover

        with session_scope(engine) as s:
            new, failed = discover(s)
        log(logger, "discover complete", new=new, failed_sources=failed)
        return 1 if failed else 0

    if args.cmd in ("hourly", "raises", "daily", "freshness", "social"):
        from collectors import ops
        from collectors.runlog import record_run

        if args.cmd == "freshness":
            with session_scope(engine) as s:
                fresh, msg = ops.freshness(s, args.max_age_hours)
            print(msg)
            return 0 if fresh else 1
        started = datetime.now(UTC)
        try:
            with session_scope(engine) as s:
                if args.cmd == "hourly":
                    failures = ops.hourly(s)
                elif args.cmd == "social":
                    failures = ops.social(s)
                elif args.cmd == "raises":
                    _, failures = ops.raises(s)
                else:
                    failures = ops.daily(s, summaries=not args.no_summaries)
        except Exception as exc:
            record_run(engine, args.cmd, started, [], crashed=f"{type(exc).__name__}: {exc}")
            raise
        record_run(engine, args.cmd, started, failures)
        for f in failures:
            print(f"SYSTEMIC FAILURE: {f}", file=sys.stderr)
        log(logger, f"{args.cmd} complete", systemic_failures=len(failures))
        return 1 if failures else 0

    if args.cmd == "summarize":
        from collectors.ai.summarize import AnthropicLLM, summarize

        settings = get_settings()
        llm = AnthropicLLM(
            model=settings.llm_model, effort=settings.llm_effort, api_key=settings.anthropic_api_key
        )
        try:
            with session_scope(engine) as s:
                statuses = summarize(s, llm, None if args.all else args.projects, force=args.force)
        except Exception as exc:
            from collectors.ai.summarize import is_fatal

            if not is_fatal(exc):
                raise
            print(
                f"Anthropic credentials missing or rejected ({type(exc).__name__}). Set "
                "ANTHROPIC_API_KEY in .env (or run `ant auth login`), then try again.",
                file=sys.stderr,
            )
            return 2
        counts: dict[str, int] = {}
        for status in statuses.values():
            counts[status.split(":", 1)[0]] = counts.get(status.split(":", 1)[0], 0) + 1
        log(logger, "summarize complete", model=llm.model, **counts)
        return 1 if counts.get("error") else 0

    if args.cmd == "score":
        from collectors.flags.run import compute, ranking_table

        with session_scope(engine) as s:
            results = compute(s, None if args.all else args.projects)
            print(ranking_table(results))
        log(logger, "score complete", projects=len(results))
        return 0

    if args.cmd == "adapter":
        fetch = _fixture_fetcher(args.fixture) if args.fixture else None
        if args.launchpad == "star":
            adapter = StarAdapter(fetch_json=fetch)
        else:
            with session_scope(engine) as s:
                rows = s.execute(
                    select(Project.mint_address, Project.slug)
                    .join(Launchpad)
                    .where(Launchpad.slug == "metadao", Project.mint_address.is_not(None))
                ).all()
            adapter = MetaDAOAdapter({m: slug for m, slug in rows}, fetch_json=fetch)
        for p in adapter.list_projects():
            print(json.dumps({"slug": p.slug, "ticker": p.ticker, "mint": p.mint_address}))
        return 0
    return 2


if __name__ == "__main__":
    sys.exit(main())
