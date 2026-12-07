"""Parsing tests on recorded fixtures (tests/fixtures/http) and labelled synthetic data."""

from datetime import UTC, datetime

import pytest
from pydantic import ValidationError

from collectors.editorial import Editorial, read_editorial
from collectors.http import Response
from collectors.sources import defillama, founders, github, liveness, market, onchain, treasury
from collectors.sources.solana import is_on_curve
from tests import synthetic
from tests.fakes import fixture_json, load_fixture, make_pda


def recorded_response(group, name):
    d = load_fixture(group, name)
    return Response(url=d["request"]["url"], **d["response"])


# --- liveness ---


def test_liveness_recorded_sites():
    trace = recorded_response("liveness", "trace")
    a = liveness.analyse(trace.url, trace)
    assert a["up"] and a["status"] == 200 and a["https"] and a["tls_ok"]
    assert a["placeholder"] is False
    assert liveness.find_app_links(trace.text)["apple"] == ["6789507729"]
    compute = recorded_response("liveness", "compute")
    assert liveness.find_github_links(compute.text) == ["anilyagiz/tdcc-exact-core"]


def test_feature_coming_soon_is_not_a_placeholder():
    umbra = recorded_response("liveness", "umbra")
    assert "coming soon" in umbra.text.lower()
    assert liveness.analyse(umbra.url, umbra)["placeholder"] is False


def test_placeholder_and_errors():
    page = "<html><title>Coming Soon</title><body>We are launching soon.</body></html>"
    r = Response(url="https://x.example", status=200, text=page, final_url="https://x.example")
    a = liveness.analyse(r.url, r)
    assert a["placeholder"] and a["placeholder_match"] == "coming soon" and a["thin_page"]
    tls = Response(
        url="https://x.example",
        status=0,
        text="",
        error="ConnectError: [SSL: CERTIFICATE_VERIFY_FAILED]",
    )
    assert liveness.analyse(tls.url, tls) == {
        "up": False,
        "status": None,
        "error": tls.error,
        "tls_ok": False,
    }
    moved = Response(
        url="http://a.example",
        status=200,
        text="",
        final_url="https://b.example/",
        redirects=["http://a.example"],
    )
    m = liveness.analyse(moved.url, moved)
    assert m["redirected"] and m["https"]


def test_github_link_extraction_skips_site_pages():
    page = """<a href="https://github.com/features">x</a> <a href="https://github.com/acme">o</a>
    <a href="https://github.com/acme/app.git">r</a> <a href="https://github.com/solo-org">s</a>"""
    assert liveness.find_github_links(page) == ["acme/app", "solo-org"]


# --- github ---


def test_github_repo_and_contributors():
    repo = github.parse_repo(fixture_json("github", "repo"))
    assert repo["full_name"] == "anilyagiz/tdcc-exact-core"
    assert repo["fork"] is False and repo["created_at"] == "2026-10-10T22:32:17Z"
    contrib = github.parse_contributors(fixture_json("github", "contributors"))
    assert contrib["count"] == 4 and contrib["capped"] is False
    assert contrib["top"][0] == {"login": "FeSens", "contributions": 1442}


def test_github_bots_are_not_contributors():
    data = [
        {"login": "dependabot[bot]", "contributions": 9, "type": "Bot"},
        {"login": "alice", "contributions": 1, "type": "User"},
    ]
    assert github.parse_contributors(data)["count"] == 1


def test_github_commit_activity_and_counts():
    weeks = fixture_json("github", "commit_activity")
    act = github.parse_commit_activity(weeks)
    assert len(weeks) == 52 and act["commits_52w"] == 1037
    assert act["last_active_week"] <= "2026-12-02"
    link = load_fixture("github", "commits_since")["response"]["headers"]["link"]
    assert github.count_from_link(link, 1) == 1453
    assert github.count_from_link(None, 1) == 1


def test_github_releases_readme_owner():
    rel = github.parse_releases(fixture_json("github", "releases"))
    assert rel["recent_count"] == len(
        [r for r in fixture_json("github", "releases") if not r.get("draft")]
    )
    readme = github.template_readme(load_fixture("github", "readme")["response"]["text"])
    assert readme == {"has_readme": True, "template": False, "match": None}
    assert github.template_readme("# React + Vite\nThis template provides a minimal setup")[
        "template"
    ]
    assert github.template_readme(None)["has_readme"] is False
    owner = github.summarise_owner_repos(
        fixture_json("github", "owner_repos_umbra"), datetime(2026, 12, 2, tzinfo=UTC)
    )
    assert owner["listed"] == len(fixture_json("github", "owner_repos_umbra"))
    assert (
        owner["non_fork"] <= owner["listed"] and owner["non_fork_pushed_30d"] <= owner["non_fork"]
    )
    assert load_fixture("github", "owner_missing")["response"]["status"] == 404


# --- founders ---


def test_founder_account_and_repos():
    acct = founders.parse_account(fixture_json("github", "user_aaroncorkyj"))
    assert acct["login"].lower() == "aaroncorkyj" and acct["created_at"]
    tops = founders.top_repos(fixture_json("github", "user_repos_aaroncorkyj"))
    assert len(tops) <= 5
    assert [t["stars"] for t in tops] == sorted((t["stars"] for t in tops), reverse=True)


def test_founder_commits_to_project():
    ev = {
        "code.contributors:o/r": {
            "top": [
                {"login": "FeSens", "contributions": 1442},
                {"login": "anilyagiz", "contributions": 3},
            ],
            "capped": False,
        }
    }
    assert founders.commits_to_project("AnilYagiz", ev) == {
        "in_any": True,
        "repos": [{"repo": "o/r", "contributions": 3}],
        "checked_repos": 1,
    }
    assert founders.commits_to_project("someone", ev)["in_any"] is False
    capped = {"code.contributors:o/r": {"top": [], "capped": True}}
    assert founders.commits_to_project("someone", capped)["in_any"] is None  # unknown, not "no"
    assert founders.commits_to_project("someone", {})["in_any"] is None


# --- onchain ---


def test_parse_recorded_mints():
    cars = onchain.parse_mint(fixture_json("rpc", "mint_cars")["result"]["value"], {})
    assert cars["program"] == "spl-token" and cars["decimals"] == 6
    assert cars["freeze_authority"]["address"] is None
    assert cars["mint_authority"]["address"] == "5n1kEkZ68h2Wb6TPB88GPgvjv5tAoLyGGPSJCwoTWkLm"
    assert cars["mint_authority"]["label"] is None
    labelled = onchain.parse_mint(
        fixture_json("rpc", "mint_cars")["result"]["value"],
        {"5n1kEkZ68h2Wb6TPB88GPgvjv5tAoLyGGPSJCwoTWkLm": "treasury"},
    )
    assert labelled["mint_authority"]["label"] == "treasury"
    compute = onchain.parse_mint(fixture_json("rpc", "mint_compute")["result"]["value"], {})
    assert (
        compute["mint_authority"]["address"] is None
        and compute["supply"] == synthetic.COMPUTE_SUPPLY
    )
    assert onchain.parse_mint(None, {}) == {"exists": False}


def test_on_curve_check():
    assert is_on_curve(synthetic.DEPLOYER)  # a wallet
    assert not is_on_curve(make_pda("anything"))  # a PDA
    assert not is_on_curve("1")  # not 32 bytes


def test_holder_labelling_wallets_only():
    largest, accounts = synthetic.holders()
    h = onchain.classify_holders(
        largest, accounts, synthetic.COMPUTE_SUPPLY, {synthetic.TREASURY: "treasury"}
    )
    assert h["top10_pct_raw"] == 57.0  # pool 20 + wallet 20 + treasury 10 + 7 x 1
    assert h["top10_pct_wallets_only"] == 29.0  # wallet 20 + 9 x 1 (pool and treasury excluded)
    assert h["program_owned_in_top20"] == 1 and h["labelled_in_top20"] == 1
    assert h["top"][0]["pct"] == 20.0


def test_deployer_parsing():
    txs = onchain.tx_list(synthetic.deployer_history())
    assert onchain.fee_payer(txs[0]) == synthetic.DEPLOYER
    assert onchain.signature(txs[0]) == "SynthSigCreate"
    mints = set().union(*(onchain.minted_in(t) for t in txs))
    assert mints == {synthetic.COMPUTE_MINT, synthetic.OTHER_MINT}
    assert onchain.tx_list([1]) == [1] and onchain.tx_list("x") == []


# --- market (synthetic: DexScreener unreachable from the build machine) ---


def test_market_summary():
    payload = synthetic.dexscreener({synthetic.COMPUTE_MINT: 73820.0})(
        "u/" + synthetic.COMPUTE_MINT, None
    )
    pairs = market.pairs_by_mint(payload)[synthetic.COMPUTE_MINT]
    s = market.summarise(pairs)
    assert s["pool_found"] and s["liquidity_usd"] == 73820.0 and s["price_usd"] == 0.25
    assert market.evidence_value(s)["liquidity_usd"] == 74000.0  # rounded for evidence
    assert market.summarise([]) == {"pool_found": False}
    with pytest.raises(ValueError):
        market.pairs_by_mint({"pairs": []})


def test_market_recorded_batch():
    by_mint = market.pairs_by_mint(fixture_json("dexscreener", "tokens_batch"))
    compute = market.summarise(by_mint[synthetic.COMPUTE_MINT])
    assert compute["pool_found"] and compute["dex_ids"] == ["meteora"]
    assert compute["liquidity_usd"] > 0 and compute["best_pair"]["url"].startswith(
        "https://dexscreener.com/"
    )
    # DualMint (PLAY) and trace: no pool, recorded as such
    assert "PLaYu3PKhGqtmvuwp7GuyTY1PG6JkwgE7R45Zqystar" not in by_mint
    assert market.summarise(by_mint.get("TrcHfHQrfCczwT1qJGXNwuh9DYQGpB23zB8XBQ5Star", [])) == {
        "pool_found": False
    }


# --- traction ---


def test_defillama_and_apple():
    p = defillama.parse_protocol(fixture_json("defillama", "protocol_loyal"))
    assert p["listed"] and p["name"] == "Loyal Earn" and p["tvl_usd"] > 0
    assert p["as_of"] >= "2026-11-01" and isinstance(p["change_30d_pct"], int)
    assert load_fixture("defillama", "revenue_loyal")["response"]["status"] == 400
    app = defillama.parse_apple(fixture_json("apple", "lookup_trace"))
    assert app["found"] and app["version"] and app["url"].startswith("https://apps.apple.com/")
    assert "seller" not in app  # personal names are never stored (rule 2.4)
    assert defillama.parse_apple({"resultCount": 0, "results": []}) == {"found": False}


# --- treasury ---


def test_stable_balances_and_limits():
    def acct(amount):
        return {
            "account": {"data": {"parsed": {"info": {"tokenAmount": {"uiAmountString": amount}}}}}
        }

    assert treasury.stable_balances(
        {"USDC": {"value": [acct("10.5"), acct("1")]}, "USDT": {"value": []}}
    ) == {"USDC": 11.5, "USDT": 0.0}
    proposals = {
        "treasury.proposal:x": {
            "outcome": "passed",
            "decided_at": "2026-10-01",
            "effect": {"type": "budget_change", "to_usd": 150000},
            "source_url": "https://s",
        }
    }
    assert treasury.latest_monthly_limit([], proposals) == (150000, "https://s")
    failed = {"treasury.proposal:x": {**proposals["treasury.proposal:x"], "outcome": "failed"}}
    assert treasury.latest_monthly_limit([], failed) is None


# --- hosts whose terms forbid automation ---


def test_no_automation_hosts_are_refused():
    from collectors.http import BlockedHost, HttpClient, blocked_host

    assert blocked_host("https://star.fun/api/projects") == "star.fun"
    assert blocked_host("https://www.metadao.fi/companies/umbra") == "metadao.fi"
    assert blocked_host("https://notstar.fun/") is None
    with pytest.raises(BlockedHost):
        HttpClient(cache_ttl=0).get("https://star.fun/api/projects")


# --- editorial ---


def test_editorial_file_validates_and_requires_sources():
    ed = read_editorial()
    assert {e.project for e in ed.defillama} == {
        "solomon",
        "loyal",
        "omnipair",
        "credible",
        "umbra",
        "p2p-protocol",
        "stonkfun",
    }
    with pytest.raises(ValidationError):
        Editorial.model_validate(
            {
                "incidents": [
                    {
                        "project": "avici",
                        "date": "2026-08-28",
                        "title": "Exploit",
                        "resolution": "reimbursed",
                    }
                ]
            }
        )


def test_missing_stablecoin_mint_is_zero_not_error():
    """protects=the daily treasury run; fails_when=a stablecoin mint that no longer exists onchain
    errors every labelled treasury; no_claim=other RPC errors (they still raise)."""
    import pytest

    from collectors.sources.solana import RpcError
    from collectors.sources.treasury import token_accounts

    class Rpc:
        def __init__(self, msg):
            self.msg = msg

        def call(self, method, params):
            raise RpcError(f"{method}: {self.msg}")

    gone = "Error getting token program id and mint: Invalid param: could not find mint"
    assert token_accounts(Rpc(gone), "o", "m") == {"value": []}
    with pytest.raises(RpcError):
        token_accounts(Rpc("rate limited"), "o", "m")
