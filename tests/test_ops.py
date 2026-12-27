"""Scheduled jobs: daily picks up new seed entries, raises is gated, freshness, failure rules."""

import shutil
from datetime import UTC, datetime, timedelta

import yaml
from sqlalchemy import func, select

from collectors import ops
from collectors.backfill import run_backfill
from collectors.config import Settings
from collectors.evidence import record_evidence
from collectors.launchpads.base import ListedRaise
from collectors.launchpads.metadao import MetaDAOAdapter
from collectors.models import CoverageScore, Evidence, Flag, Launchpad, Project, Raise
from collectors.seed import load_seeds
from tests import synthetic
from tests.conftest import SEEDS
from tests.fakes import FakeHttp

NO_KEYS = Settings(
    helius_api_key=None, solana_rpc_url=None, anthropic_api_key=None, github_token=None
)


def seeded(session):
    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    run_backfill(session, SEEDS / "evidence_2026-12-02.json")
    session.commit()
    return session


def offline_http():
    http = FakeHttp(unknown_get_status=404)
    http.route(
        "https://api.dexscreener.com/tokens/v1/solana/",
        synthetic.dexscreener({synthetic.COMPUTE_MINT: 73820.0}),
    )
    return http


def test_systemic_failures_only_for_widespread_errors():
    ok = {"github": {"a": "ok:1", "b": "error:x", "c": "ok:0", "d": "skipped:no repo"}}
    assert ops.systemic_failures(ok) == []
    bad = {
        "onchain": {
            "a": "error:HttpError 401",
            "b": "error:HttpError 401",
            "c": "ok:2",
            "d": "skipped:x",
        }
    }
    out = ops.systemic_failures(bad)
    assert len(out) == 1 and out[0].startswith("onchain: 2/3")
    assert ops.systemic_failures({"news": {"a": "skipped:none"}}) == []


def test_freshness(session):
    fresh, msg = ops.freshness(session)
    assert fresh is False and "no evidence" in msg
    seeded(session)
    latest = session.scalar(select(func.max(Evidence.last_checked_at)))
    latest = latest.replace(tzinfo=UTC) if latest.tzinfo is None else latest
    assert ops.freshness(session, 48, now=latest + timedelta(hours=47))[0] is True
    stale, msg = ops.freshness(session, 48, now=latest + timedelta(hours=49))
    assert stale is False and "49.0 hours" in msg


def test_daily_picks_up_a_new_seed_entry(session, tmp_path):
    seeded(session)
    seeds = tmp_path / "seeds"
    shutil.copytree(SEEDS, seeds)
    projects = yaml.safe_load((seeds / "projects.yaml").read_text())
    projects.append(
        {
            "slug": "newco",
            "name": "NewCo",
            "ticker": "NEW",
            "launchpad": "metadao",
            "launchpad_url": "https://metadao.fi/companies/newco",
            "website_url": "https://newco.example/",
            "mint_address": "NEWcoXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXmeta",
            "category": "utility",
            "team": [],
            "repos": [],
        }
    )
    (seeds / "projects.yaml").write_text(yaml.safe_dump(projects, sort_keys=False))

    failures = ops.daily(session, NO_KEYS, http=offline_http(), seeds_dir=seeds)
    session.commit()
    assert failures == []
    newco = session.scalar(select(Project).where(Project.slug == "newco"))
    assert newco is not None
    site = session.scalar(
        select(Evidence).where(
            Evidence.project_id == newco.id, Evidence.key == "product.site:website"
        )
    )
    assert site is not None and site.value_json["up"] is False  # checked, offline 404
    assert (
        session.scalar(select(func.count()).select_from(Flag).where(Flag.project_id == newco.id))
        > 0
    )
    assert (
        session.scalar(select(CoverageScore).where(CoverageScore.project_id == newco.id))
        is not None
    )


def test_raises_does_nothing_without_an_active_raise(session):
    seeded(session)
    http = offline_http()
    ran, failures = ops.raises(session, NO_KEYS, http=http)
    assert ran is False and failures == []
    assert not [c for c in http.calls if "dexscreener" in c and "COMPUTE" in c]


def test_raises_refreshes_live_projects(session):
    seeded(session)
    compute = session.scalar(select(Project).where(Project.slug == "compute-4wtwlfkm"))
    star = session.scalar(select(Launchpad).where(Launchpad.slug == "star"))
    now = datetime.now(UTC)
    session.add(
        Raise(
            project_id=compute.id,
            launchpad_id=star.id,
            status="live",
            cap_usd=100000,
            starts_at=now - timedelta(hours=2),
            ends_at=now + timedelta(days=1),
            source_url="https://star.fun/projects/compute-4wtwlfkm",
            fetched_at=now,
        )
    )
    session.commit()
    ran, failures = ops.raises(session, NO_KEYS, http=offline_http())
    assert ran is True and failures == []
    dex = session.scalar(
        select(Evidence).where(
            Evidence.project_id == compute.id, Evidence.key == "market.dexscreener"
        )
    )
    assert dex is not None and dex.value_json["pool_found"] is True


def test_upsert_raises_is_idempotent(session):
    seeded(session)
    start = datetime(2026, 12, 3, tzinfo=UTC)
    r = ListedRaise(
        launchpad="metadao",
        project_slug="umbra",
        status="upcoming",
        source_url="https://x.example",
        cap_usd=1_000_000,
        committed_usd=3_000_000,
        starts_at=start,
        ends_at=start + timedelta(days=4),
    )
    assert ops.upsert_raises(session, [r]) == 1
    ops.upsert_raises(session, [r])
    session.commit()
    rows = session.scalars(select(Raise).where(Raise.status == "upcoming")).all()
    assert len(rows) == 1 and rows[0].oversubscription_x == 3.0


def test_star_adapter_stays_off_by_default(session):
    seeded(session)
    adapters = ops.allowed_adapters(session, NO_KEYS)
    assert [type(a) for a in adapters] == [MetaDAOAdapter]


def test_hourly_updates_market_and_scores(session):
    seeded(session)
    record_evidence(
        session,
        project_id=1,
        kind="check",
        category="market",
        key="market.liquidity_usd",
        value={"value": 1.0},
        source_url="https://x.example",
        fetched_at=datetime(2026, 1, 1, tzinfo=UTC),
        collector="test",
    )
    session.commit()
    assert ops.hourly(session, http=offline_http()) == []
    assert session.scalar(select(func.count()).select_from(Flag)) > 0


def test_hourly_tolerates_single_discovery_429_but_fails_on_real_errors(session, monkeypatch):
    seeded(session)
    monkeypatch.setattr(
        "collectors.discovery.discover",
        lambda s, http=None: (
            [],
            ["metadao: HttpError: HTTP 429 for https://api.geckoterminal.com/"],
        ),
    )
    assert ops.hourly(session, http=offline_http()) == []

    monkeypatch.setattr(
        "collectors.discovery.discover",
        lambda s, http=None: (
            [],
            ["metadao: HttpError: HTTP 500 for https://api.geckoterminal.com/"],
        ),
    )
    failures = ops.hourly(session, http=offline_http())
    assert len(failures) == 1 and "HTTP 500" in failures[0]

    monkeypatch.setattr(
        "collectors.discovery.discover",
        lambda s, http=None: ([], ["metadao: HttpError: HTTP 429", "star: HttpError: HTTP 429"]),
    )
    assert len(ops.hourly(session, http=offline_http())) == 2
