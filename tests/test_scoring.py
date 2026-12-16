"""v2 coverage scores: category thresholds, the research-pass ranking, and DB writes."""

import json
from datetime import UTC, datetime

import pytest
from sqlalchemy import func, select

from collectors.backfill import run_backfill
from collectors.config import Settings
from collectors.flags.run import compute
from collectors.models import CoverageScore, Flag, Project
from collectors.run import run
from collectors.scoring import coverage as c
from collectors.seed import load_seeds
from tests.conftest import SEEDS
from tests.fakes import FakeHttp
from tests.test_flags import mint, repo, view

RESEARCH = json.loads((SEEDS / "evidence_2026-12-02.json").read_text())
RESEARCH_SLUGS = [p["slug"] for p in RESEARCH["projects"]]
CHECKED = datetime(2026, 12, 2, 12, tzinfo=UTC)


@pytest.fixture
def backfilled(session):
    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    run_backfill(session, SEEDS / "evidence_2026-12-02.json")
    session.commit()
    return session


# --- category thresholds ---


def test_market_thresholds():
    both = view(
        {
            "market.dexscreener": {"pool_found": True, "liquidity_usd": 300000.0},
            "market.holder_count": {"value": 1200},
        }
    )
    one = view({"market.dexscreener": {"pool_found": True, "liquidity_usd": 300000.0}})
    assert c.score(both).scores["market"] == 2
    assert c.score(one).scores["market"] == 1
    assert c.score(view()).scores["market"] is None


def test_market_no_pool_reason_says_checked_not_unknown():
    """protects=the Market reason shown on project pages; fails_when=a checked 'no DEX pool'
    reads as 'liquidity unknown'; no_claim=the score itself (0 is right: no pool, few holders)."""
    card = c.score(
        view({"market.dexscreener": {"pool_found": False}, "market.holder_count": {"value": 76}})
    )
    assert card.scores["market"] == 0
    assert card.reasons["market"] == "no DEX pool; 76 holders"


def test_build_accepts_verified_shipping_without_code():
    """The v1 lesson: closed-source businesses aren't marked down if shipping is verifiable."""
    app = view({"traction.app_store:apple:1": {"found": True, "name": "App", "version": "2.0"}})
    card = c.score(app)
    assert card.scores["build"] == 2 and "App Store" in card.reasons["build"]
    busy = view({f"code.repo:o/r{i}": repo(full_name=f"o/r{i}") for i in range(3)})
    assert c.score(busy).scores["build"] == 2
    quiet = view({"code.repo:o/r": repo(pushed_at="2025-01-01T00:00:00Z")})
    assert c.score(quiet).scores["build"] == 1
    # nothing checked is unknown, never 0; checked and found nothing is 0
    assert c.score(view()).scores["build"] is None
    team_only = view({"team.github_account:a": {"exists": True, "login": "a"}})
    assert c.score(team_only).scores["build"] is None
    looked = view({"code.github_owner:o": {"exists": False}})
    assert c.score(looked).scores["build"] == 0


def test_runway_and_claim_label():
    card = c.score(view({"treasury.runway_months": ({"value": 17.6}, "claim")}))
    assert card.scores["runway"] == 1 and "company-reported" in card.reasons["runway"]
    assert (
        c.score(view({"treasury.runway_months": ({"value": 18.0}, "claim")})).scores["runway"] == 2
    )
    assert c.score(view()).scores["runway"] is None


def test_safety_levels():
    assert c.score(view({"token.mint": mint()})).scores["safety"] == 2
    assert (
        c.score(view({"token.mint": mint(mint_addr="A", label="treasury")})).scores["safety"] == 2
    )
    assert c.score(view({"token.mint": mint(mint_addr="A")})).scores["safety"] == 1
    no_treasury = c.score(view({"token.mint": mint(mint_addr="A")}))
    assert "no published treasury" in no_treasury.reasons["safety"]
    assert c.score(view({"token.mint": mint(freeze="F")})).scores["safety"] == 0
    reimbursed = {
        "incident:2026-08-28:x": {
            "date": "2026-08-28",
            "title": "Exploit",
            "resolution": "reimbursed",
        }
    }
    assert c.score(view({"token.mint": mint(), **reimbursed})).scores["safety"] == 1
    unresolved = {
        "incident:2026-08-28:x": {
            "date": "2026-08-28",
            "title": "Exploit",
            "resolution": "unresolved",
        }
    }
    assert c.score(view({"token.mint": mint(), **unresolved})).scores["safety"] == 0
    assert c.score(view()).scores["safety"] is None  # unknown is never 0 and never passing


def test_traction_levels():
    indep = view({"traction.defillama_tvl:x": {"listed": True, "tvl_usd": 5e5}})
    claim = view(
        {"traction.summary": ({"text": "x", "sources": [], "research_strength": 2}, "claim")}
    )
    assert c.score(indep).scores["traction"] == 2
    assert c.score(claim).scores["traction"] == 1  # a claim never scores 2
    assert c.score(view()).scores["traction"] is None


def test_ties_sort_by_traction_then_red_flags_then_liquidity():
    rows = [
        ("a", c.sort_key(6, 1, 0, 9e6)),
        ("b", c.sort_key(6, 2, 3, 1.0)),
        ("c", c.sort_key(6, 1, 0, 1e6)),
        ("d", c.sort_key(6, 1, 1, 9e9)),
        ("e", c.sort_key(7, 0, 9, 0)),
    ]
    assert [s for s, _ in sorted(rows, key=lambda r: r[1])] == ["e", "b", "a", "c", "d"]


# --- reproducing the research pass ---

V1_TO_V2 = {
    "traction": "traction",
    "code": "build",
    "runway": "runway",
    "market": "market",
    "safety": "safety",
}


def test_v2_reproduces_research_scores(backfilled):
    results = {r.slug: r for r in compute(backfilled, RESEARCH_SLUGS, now=CHECKED)}
    for p in RESEARCH["projects"]:
        card = results[p["slug"]].card
        v1 = {V1_TO_V2[k]: v for k, v in p["scores"].items()}
        # v1 wrote unknown as 0; v3 keeps it as None, so compare with None read as 0.
        known = {k: (v or 0) for k, v in card.scores.items()}
        assert known == v1, (p["slug"], card.scores, v1, card.reasons)
        assert card.total == p["score"]


def test_v2_ranking_matches_research(backfilled):
    """v1 order is projects.yaml `rank`. v3 dropped the old below-raise red flag (it compared FDV
    with the amount raised), so the documented star/trace tie-break swap is gone. An unlabelled mint
    authority with no treasury on file is now Unknown, not red, so Avici's only red flag is gone and
    its tie with Umbra falls to liquidity (Avici's is higher)."""
    v2_order = [r.slug for r in compute(backfilled, RESEARCH_SLUGS, now=CHECKED)]
    expected = list(RESEARCH_SLUGS)
    i, j = expected.index("umbra"), expected.index("avici")
    expected[i], expected[j] = expected[j], expected[i]
    assert v2_order == expected


def test_live_traction_moves_scores_as_documented(backfilled):
    """With live traction evidence (recorded DefiLlama + App Store responses):
    Loyal's DefiLlama TVL is independent usage (traction 1 -> 2), and Trace's App Store listing is
    verified shipping (build 0 -> 2)."""
    run(backfilled, ["traction"], ["loyal", "trace-trchfhqr"], http=FakeHttp(), settings=Settings())
    res = {r.slug: r for r in compute(backfilled, ["loyal", "trace-trchfhqr"], now=CHECKED)}
    assert res["loyal"].card.scores["traction"] == 2 and res["loyal"].card.total == 7
    assert res["trace-trchfhqr"].card.scores["build"] == 2 and res["trace-trchfhqr"].card.total == 4


# --- persistence ---


def test_flags_and_scores_are_written_and_recompute_cleanly(backfilled):
    compute(backfilled, None, now=CHECKED)
    backfilled.commit()
    n_projects = backfilled.scalar(
        select(func.count())
        .select_from(Project)
        .where(Project.status.in_(("active", "discovered")))
    )
    from collectors.flags.rules import RULES

    assert backfilled.scalar(select(func.count()).select_from(Flag)) == n_projects * len(RULES)
    compute(backfilled, None, now=CHECKED)  # same timestamp: replaces, doesn't duplicate
    backfilled.commit()
    assert backfilled.scalar(select(func.count()).select_from(Flag)) == n_projects * len(RULES)
    v2 = [
        s
        for s in backfilled.scalars(select(CoverageScore)).all()
        if s.scores_json.get("version") == "v2"
    ]
    assert len(v2) == n_projects
    sample = v2[0].scores_json
    assert set(c.CATEGORIES) <= set(sample) and set(sample["reasons"]) == set(c.CATEGORIES)
    assert {"red", "green", "unknown"} == set(sample["flags"])
    for f in backfilled.scalars(select(Flag).where(Flag.triggered.is_(True))).all():
        assert f.evidence_ids, f.rule_id  # every triggered flag cites evidence
    # the two COMPUTE tokens come from different Star deployers; the two PULLFUN tokens don't
    flags = {
        (p.slug, f.rule_id): f
        for f, p in backfilled.execute(
            select(Flag, Project).join(Project, Project.id == Flag.project_id)
        ).all()
    }
    assert flags[("compute-ekqix4ur", "lookalike_ticker")].triggered is True
    assert flags[("pullfun-6sbz2bs8", "lookalike_ticker")].triggered is False
