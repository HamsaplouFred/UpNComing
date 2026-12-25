"""Collector runs against offline HTTP: evidence written, idempotent, fault-isolated."""

from datetime import date

import pytest
from sqlalchemy import func, select

from collectors.config import Settings
from collectors.http import Response
from collectors.models import Evidence, KnownAccount, Project, RepoWeeklyActivity, TokenSnapshot
from collectors.run import run
from collectors.seed import load_seeds
from collectors.sources.github import GitHubCollector
from tests import synthetic
from tests.conftest import SEEDS
from tests.fakes import FakeHttp

HELIUS = "https://mainnet.helius-rpc.com/?api-key=test-key"
OPTS = {
    "transactionDetails": "full",
    "sortOrder": "asc",
    "encoding": "jsonParsed",
    "maxSupportedTransactionVersion": 1,
}


@pytest.fixture
def seeded(session):
    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    session.commit()
    return session


def compute_http() -> FakeHttp:
    """Everything the Compute project needs: recorded where possible, synthetic otherwise."""
    http = FakeHttp()
    # the website collector must obey robots.txt: this one allows no extra pages
    http.add_get(
        "https://decentralizedcompute.company/robots.txt", 200, "User-agent: *\nDisallow: /"
    )
    # the seed URL has a trailing slash added by validation
    largest, accounts = synthetic.holders()
    mint = synthetic.COMPUTE_MINT
    from tests.fakes import fixture_json

    http.add_rpc(
        HELIUS,
        "getAccountInfo",
        [mint, {"encoding": "jsonParsed"}],
        fixture_json("rpc", "mint_compute")["result"],
    )
    http.add_rpc(
        HELIUS, "getTokenLargestAccounts", [mint], {"context": {"slot": 1}, "value": largest}
    )
    http.add_rpc(
        HELIUS,
        "getMultipleAccounts",
        [[a["address"] for a in largest], {"encoding": "jsonParsed"}],
        {"context": {"slot": 1}, "value": accounts},
    )
    http.add_rpc(
        HELIUS,
        "getTokenAccounts",
        {"mint": mint, "page": 1, "limit": 1000, "options": {"showZeroBalance": False}},
        synthetic.das_token_accounts(),
    )
    http.add_rpc(
        HELIUS, "getTransactionsForAddress", [mint, {**OPTS, "limit": 1}], synthetic.mint_history()
    )
    http.add_rpc(
        HELIUS,
        "getTransactionsForAddress",
        [synthetic.DEPLOYER, {**OPTS, "limit": 100}],
        synthetic.deployer_history(),
    )
    http.route(
        "https://api.dexscreener.com/tokens/v1/solana/", synthetic.dexscreener({mint: 73820.0})
    )
    http.route(HELIUS, no_futarchy_accounts)  # this token has no futarchy DAO
    return http


def no_futarchy_accounts(url, body):
    if body.get("method") != "getProgramAccounts":
        raise LookupError
    return {"jsonrpc": "2.0", "id": 1, "result": []}


def evidence(session, slug):
    p = session.scalar(select(Project).where(Project.slug == slug))
    rows = session.scalars(select(Evidence).where(Evidence.project_id == p.id)).all()
    return {r.key: r for r in rows}


def test_compute_project_end_to_end(seeded):
    settings = Settings(helius_api_key="test-key", github_token=None)
    http = compute_http()
    seeded.add(
        KnownAccount(
            address=synthetic.TREASURY, label="treasury", source_url="https://example.com/t"
        )
    )
    seeded.commit()
    results = run(seeded, ["all"], ["compute-4wtwlfkm"], http=http, settings=settings)
    statuses = {c: r["compute-4wtwlfkm"] for c, r in results.items()}
    assert not [s for s in statuses.values() if s.startswith("error")], statuses
    assert statuses["liveness"].startswith("ok") and statuses["github"].startswith("ok")
    assert statuses["onchain"].startswith("ok") and statuses["market"].startswith("ok")
    assert statuses["founders"].startswith("skipped")  # Anil Yagiz has no published GitHub username

    ev = evidence(seeded, "compute-4wtwlfkm")
    assert ev["code.github_links:website"].value_json == {"links": ["anilyagiz/tdcc-exact-core"]}
    assert ev["code.repo:anilyagiz/tdcc-exact-core"].value_json["fork"] is False
    assert (
        ev["code.contributors:anilyagiz/tdcc-exact-core"].value_json["top"][0]["login"] == "FeSens"
    )
    assert ev["code.commits_since_launch:anilyagiz/tdcc-exact-core"].value_json["count"] == 1453
    assert ev["token.mint"].value_json["mint_authority"]["address"] is None
    assert ev["token.top_holders"].value_json["top10_pct_wallets_only"] == 29.0
    assert ev["market.holder_count"].value_json == {"value": 2.0, "at_least": False}
    assert ev["token.deployer"].value_json["matches_claim"] is True
    assert ev["token.deployer_mints"].value_json["other_mints"] == [synthetic.OTHER_MINT]
    assert ev["market.dexscreener"].value_json["pool_found"] is True
    assert all(r.source_url.startswith("http") for r in ev.values())

    proj = seeded.scalar(select(Project).where(Project.slug == "compute-4wtwlfkm"))
    snaps = seeded.scalars(select(TokenSnapshot).where(TokenSnapshot.project_id == proj.id)).all()
    assert len(snaps) == 1  # onchain + market share the hourly row
    assert snaps[0].liquidity_usd == 73820.0 and snaps[0].top10_pct_wallets_only == 29.0
    assert seeded.scalar(select(func.count()).select_from(RepoWeeklyActivity)) == 52

    # idempotent: a second run adds no evidence
    before = seeded.scalar(select(func.count()).select_from(Evidence))
    again = run(seeded, ["all"], ["compute-4wtwlfkm"], http=http, settings=settings)
    assert all(
        r["compute-4wtwlfkm"] in ("ok:0",) or r["compute-4wtwlfkm"].startswith("skipped")
        for r in again.values()
    ), again
    assert seeded.scalar(select(func.count()).select_from(Evidence)) == before


def test_run_all_projects_offline_is_isolated_and_idempotent(seeded):
    """Every site 404s, no RPC configured, DexScreener has pools for two mints. Nothing errors,
    every project gets evidence, and a re-run creates no duplicates."""
    http = FakeHttp(unknown_get_status=404)
    http.route(
        "https://api.dexscreener.com/tokens/v1/solana/",
        synthetic.dexscreener(
            {
                synthetic.COMPUTE_MINT: 73820.0,
                "CARSsxWPkpQWvfyRBwfGMGvysJBHdHGfE46X5MNgmeta": 305829.0,
            }
        ),
    )
    settings = Settings(helius_api_key=None, solana_rpc_url=None)
    results = run(seeded, ["all"], None, http=http, settings=settings)
    errors = {(c, p): s for c, r in results.items() for p, s in r.items() if s.startswith("error")}
    assert not errors, errors
    assert all(s.startswith("skipped") for s in results["onchain"].values())
    # Star's own token site is star.fun, whose terms forbid automated access: never probed
    assert results["liveness"]["star-stargwr5"].startswith("skipped")
    assert not [c for c in http.calls if "star.fun" in c or "metadao.fi" in c]
    projects = seeded.scalars(
        select(Project).where(Project.status.in_(("active", "discovered")))
    ).all()
    # a pre-token raise with no site (e.g. pepper) has nothing any collector can check yet
    checkable = [p for p in projects if p.mint_address or p.website_url or p.app_url or p.docs_url]
    assert len(checkable) >= len(projects) - 1
    for p in checkable:
        n = seeded.scalar(
            select(func.count()).select_from(Evidence).where(Evidence.project_id == p.id)
        )
        assert n > 0, p.slug
    # removed projects (e.g. Flash.Trade) are skipped by collectors
    assert "faf-fafxvxnk" not in results["liveness"]
    trace = evidence(seeded, "trace-trchfhqr")
    assert trace["market.dexscreener"].value_json == {
        "pool_found": False
    }  # "no pool" is evidence too
    assert trace["product.site:website"].value_json["up"] is True  # recorded fixture
    assert trace["traction.app_store:apple:6789507729"].value_json["found"] is True
    avici = evidence(seeded, "avici")
    assert avici["product.site:website"].value_json == {
        "up": False,
        "status": 404,
        "final_url": "https://avici.money/",
        "redirected": False,
        "https": True,
        "tls_ok": True,
        "title": None,
        "placeholder": False,
        "placeholder_match": None,
        "thin_page": True,
    }
    ripcars = evidence(seeded, "ripcars")
    assert ripcars["traction.follow_on_funding:2026-10-29"].value_json["amount_usd"] == 1500000
    umbra = evidence(seeded, "umbra")
    assert (
        umbra["treasury.proposal:editorial:umbra-v2-monthly-budget"].value_json["effect"]["to_usd"]
        == 150000
    )

    before = seeded.scalar(select(func.count()).select_from(Evidence))
    again = run(seeded, ["all"], None, http=http, settings=settings)
    assert not [s for r in again.values() for s in r.values() if s.startswith("error")]
    assert seeded.scalar(select(func.count()).select_from(Evidence)) == before


def test_one_project_failing_does_not_stop_the_run(seeded):
    http = FakeHttp(unknown_get_status=404)

    def boom(url, _body):
        raise RuntimeError("upstream exploded")

    # only Avici's owner listing explodes; Umbra (recorded) and Loyal (404) carry on
    http.route("https://api.github.com/users/Avici-Labs/", boom)
    res = run(seeded, ["github"], ["umbra", "avici", "loyal"], http=http, settings=Settings())
    assert res["github"]["avici"].startswith("error:RuntimeError")
    assert res["github"]["umbra"].startswith("ok:")
    assert not res["github"]["loyal"].startswith("error")


def test_a_dropped_db_connection_does_not_stop_the_run(seeded, monkeypatch):
    from sqlalchemy.exc import PendingRollbackError

    real_commit, dropped = seeded.commit, []

    def commit():
        if not dropped:  # the first project's commit finds the connection gone, as in daily runs
            dropped.append(1)
            raise PendingRollbackError("connection dropped")
        real_commit()

    monkeypatch.setattr(seeded, "commit", commit)
    http = FakeHttp(unknown_get_status=404)
    res = run(seeded, ["github"], ["umbra", "avici", "loyal"], http=http, settings=Settings())
    statuses = [res["github"][slug] for slug in ("avici", "loyal", "umbra")]  # run order
    assert statuses[0].startswith("error:PendingRollbackError") and dropped
    assert not any(s.startswith("error") for s in statuses[1:])


class SequenceHttp(FakeHttp):
    def __init__(self, sequence):
        super().__init__(unknown_get_status=404)
        self.sequence = sequence

    def get(self, url, headers=None, *, raise_errors=True):
        if url.endswith("/stats/commit_activity") and self.sequence:
            status, payload = self.sequence.pop(0)
            return Response(url=url, status=status, text=payload)
        return super().get(url, headers, raise_errors=raise_errors)


def test_commit_activity_retries_202(seeded):
    http = SequenceHttp(
        [(202, "{}"), (202, "{}"), (200, '[{"week": 1785628800, "total": 3, "days": []}]')]
    )
    sleeps = []
    gh = GitHubCollector(sleep=sleeps.append)
    from collectors.sources.base import Context

    proj = seeded.scalar(select(Project).where(Project.slug == "compute-4wtwlfkm"))
    ctx = Context(session=seeded, http=http, settings=Settings())
    repo = proj.repos[0]
    gh._collect_repo(ctx, proj, repo)
    assert sleeps == [2, 4]
    weeks = seeded.scalars(select(RepoWeeklyActivity)).all()
    assert [(w.week_start, w.commits) for w in weeks] == [(date(2026, 8, 2), 3)]


def test_unknown_collector_or_project_rejected(seeded):
    with pytest.raises(ValueError):
        run(seeded, ["nope"], None, http=FakeHttp(), settings=Settings())
    with pytest.raises(ValueError):
        run(seeded, ["github"], ["no-such-project"], http=FakeHttp(), settings=Settings())


def test_github_rate_limit_is_a_clear_error(seeded):
    http = FakeHttp(unknown_get_status=404)
    # overrides the recorded 200 for this repo
    http.add_get(
        "https://api.github.com/repos/anilyagiz/tdcc-exact-core",
        403,
        {"message": "rate limit"},
        headers={"x-ratelimit-remaining": "0", "x-ratelimit-reset": "1796230000"},
    )
    res = run(
        seeded, ["github"], ["compute-4wtwlfkm"], http=http, settings=Settings(github_token=None)
    )
    assert "GitHubRateLimited" in res["github"]["compute-4wtwlfkm"]
    assert "GITHUB_TOKEN" in res["github"]["compute-4wtwlfkm"]
