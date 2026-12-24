"""Every flag rule: a triggered case, a not-triggered case and an Unknown case (pure, no DB)."""

from datetime import UTC, date, datetime, timedelta
from itertools import count

import pytest

from collectors.flags import rules as r
from collectors.flags.view import Item, Peer, View

NOW = datetime(2026, 12, 2, 12, tzinfo=UTC)
LAUNCH = date(2026, 7, 1)
_ids = count(1)


def ago(days: int) -> str:
    return (NOW - timedelta(days=days)).isoformat().replace("+00:00", "Z")


def view(items: dict | None = None, **kw) -> View:
    """items: {key: value} or {key: (value, kind)}."""
    built = {}
    for key, spec in (items or {}).items():
        value, kind = spec if isinstance(spec, tuple) else (spec, "check")
        built[key] = Item(
            next(_ids), key, kind, key.split(".")[0], value, "https://src.example", NOW
        )
    defaults = {"slug": "p", "ticker": "TKN", "launch_date": LAUNCH, "now": NOW}
    return View(items=built, **(defaults | kw))


def repo(**kw):
    return {
        "exists": True,
        "full_name": "o/r",
        "fork": False,
        "created_at": "2025-01-01T00:00:00Z",
        "pushed_at": ago(5),
    } | kw


def mint(mint_addr=None, label=None, freeze=None):
    return {
        "exists": True,
        "mint_authority": {"address": mint_addr, "label": label, "is_pda": False},
        "freeze_authority": {"address": freeze, "label": None, "is_pda": None},
    }


A, B = "AAAA1111", "BBBB2222"

CASES = {
    "repo_young": (
        {"code.repo:o/r": repo(created_at="2026-06-20T00:00:00Z")},
        {"code.repo:o/r": repo(created_at="2025-01-01T00:00:00Z")},
        {},
    ),
    "no_commits_since_launch": (
        {"code.commits_since_launch:o/r": {"count": 0}},
        {"code.commits_since_launch:o/r": {"count": 12}},
        {},
    ),
    "repo_is_fork_or_template": (
        {"code.repo:o/r": repo(fork=True, parent="up/stream")},
        {"code.repo:o/r": repo(), "code.readme:o/r": {"template": False}},
        {},
    ),
    "single_contributor": (
        {"code.contributors:o/r": {"count": 1, "top": []}},
        {"code.contributors:o/r": {"count": 4, "top": []}},
        {},
    ),
    "founder_not_in_repo": (
        {"team.commits_to_project:alice": {"in_any": False}},
        {"team.commits_to_project:alice": {"in_any": True}},
        {"team.commits_to_project:alice": {"in_any": None}},
    ),
    "freeze_authority_active": (
        {"token.mint": mint(freeze=B)},
        {"token.mint": mint()},
        {},
    ),
    "holder_concentration": (
        {"token.top_holders": {"top10_pct_wallets_only": 61.0, "top10_pct_raw": 80.0}},
        {"token.top_holders": {"top10_pct_wallets_only": 22.0, "top10_pct_raw": 70.0}},
        {},
    ),
    "low_liquidity": (
        {"market.dexscreener": {"pool_found": True, "liquidity_usd": 4000.0}},
        {"market.dexscreener": {"pool_found": True, "liquidity_usd": 90000.0}},
        {"market.dexscreener": {"pool_found": False}},
    ),
    "deployer_dead_tokens": (
        {
            "token.deployer_mints": {"other_mints": ["m1", "m2"], "scanned_tx": 100},
            "token.deployer_mints_market": {
                "mints": {
                    "m1": {"pool_found": False},
                    "m2": {"pool_found": True, "liquidity_usd": 50.0},
                }
            },
        },
        {"token.deployer_mints": {"other_mints": [], "scanned_tx": 40}},
        {"token.deployer_mints": {"other_mints": ["m1"], "scanned_tx": 100}},
    ),
    "site_down": (
        {"product.site:website": {"up": False, "status": 404}},
        {"product.site:website": {"up": True, "status": 200}},
        {},
    ),
    "runway_short": (
        {"treasury.runway_months": ({"value": 4.0}, "claim")},
        {"treasury.runway_months": ({"value": 12.0}, "claim")},
        {},
    ),
    "mcap_below_treasury": (
        {
            "market.dexscreener": {"pool_found": True, "fdv_usd": 1_000_000.0},
            "treasury.onchain:main": {"stable_usd": 2_000_000},
        },
        {
            "market.dexscreener": {"pool_found": True, "fdv_usd": 9_000_000.0},
            "treasury.onchain:main": {"stable_usd": 2_000_000},
        },
        {"treasury.raised_usd": {"value": 2_000_000}},
    ),
    "budget_increase": (
        {
            "treasury.proposal:x": {
                "outcome": "passed",
                "effect": {"type": "budget_change", "from_usd": 100000, "to_usd": 150000},
            }
        },
        {
            "treasury.proposal:x": {
                "outcome": "passed",
                "effect": {"type": "budget_change", "from_usd": 150000, "to_usd": 90000},
            }
        },
        {
            "treasury.proposal:x": {
                "outcome": "passed",
                "effect": {"type": "budget_change", "from_usd": None, "to_usd": 150000},
            }
        },
    ),
    "incident_recent": (
        {
            "incident:2026-10-01:hack": {
                "date": "2026-10-01",
                "title": "Hack",
                "resolution": "reimbursed",
            }
        },
        {
            "incident:2025-01-01:hack": {
                "date": "2025-01-01",
                "title": "Hack",
                "resolution": "resolved",
            }
        },
        {},
    ),
    "no_market": (
        {"market.dexscreener": {"pool_found": False}},
        {"market.dexscreener": {"pool_found": True, "liquidity_usd": 1.0}},
        {},
    ),
    "active_development": (
        {"code.repo:o/r": repo(pushed_at=ago(3))},
        {"code.repo:o/r": repo(pushed_at=ago(100))},
        {},
    ),
    "multi_contributor": (
        {"code.contributors:o/r": {"count": 3, "top": []}},
        {"code.contributors:o/r": {"count": 2, "top": []}},
        {},
    ),
    "shipped_release": (
        {"traction.app_store:apple:1": {"found": True, "name": "App", "version": "1.2"}},
        {
            "code.releases:o/r": {
                "recent_count": 1,
                "latest": {"tag": "v1", "published_at": ago(400)},
            }
        },
        {},
    ),
    "product_live": (
        {"product.site:website": {"up": True, "placeholder": False, "title": "App"}},
        {"product.site:website": {"up": True, "placeholder": True}},
        {},
    ),
    "authorities_safe": (
        {"token.mint": mint()},
        {"token.mint": mint(freeze=B)},
        {},
    ),
    "doxxed_with_track_record": (
        {
            "team.github_account:alice": {
                "exists": True,
                "login": "alice",
                "created_at": "2018-03-01T00:00:00Z",
            },
            "team.commits_to_project:alice": {"in_any": True},
        },
        {
            "team.github_account:alice": {
                "exists": True,
                "login": "alice",
                "created_at": "2026-05-01T00:00:00Z",
            },
            "team.commits_to_project:alice": {"in_any": True},
        },
        {},
    ),
    "independent_traction": (
        {"traction.defillama_tvl:x": {"listed": True, "tvl_usd": 350000.0}},
        {
            "traction.summary": (
                {"text": "We have users", "sources": ["https://metadao.fi/"]},
                "claim",
            )
        },
        {},
    ),
    "no_token_use": (
        {
            "token.stated_uses": ({"uses": [], "pages_read": 3, "words": 900}, "claim"),
            "treasury.futarchy_dao": {"found": False},
        },
        {"token.stated_uses": ({"uses": ["staking"], "pages_read": 3, "words": 900}, "claim")},
        {"token.stated_uses": ({"uses": [], "pages_read": 3, "words": 900}, "claim")},
    ),
    "long_runway": (
        {"treasury.runway_months": ({"value": 21.0}, "claim")},
        {"treasury.runway_months": ({"value": 11.0}, "claim")},
        {},
    ),
}

RULES = {rule.id: rule for rule in r.RULES}


def test_every_rule_is_covered():
    special = {
        "lookalike_ticker",
        "follow_on_funding",
        "below_raise_price",
        "mint_authority_unlabelled",
    }  # tested below
    assert set(CASES) | special == set(RULES)


@pytest.mark.parametrize("rule_id", sorted(CASES))
def test_rule_triggered_not_triggered_unknown(rule_id):
    triggered, not_triggered, unknown = CASES[rule_id]
    check = RULES[rule_id].check
    t = check(view(triggered))
    assert t.triggered is True, t
    assert t.evidence_ids, "a triggered flag must cite evidence"
    assert check(view(not_triggered)).triggered is False
    u = check(view(unknown))
    assert u.triggered is None and u.detail


def test_lookalike_ticker():
    me = {"deployer": "D1", "deployer_evidence_id": 7}
    other_deployer = view(peers=[Peer("copy", "tkn", "D2", 8)], **me)
    hit = r.lookalike_ticker(other_deployer)
    assert hit.triggered is True and hit.evidence_ids == [7, 8]
    assert r.lookalike_ticker(view(peers=[Peer("x", "OTHER", "D2")], **me)).triggered is False
    assert r.lookalike_ticker(view(peers=[Peer("same-team", "TKN", "D1")], **me)).triggered is False
    assert r.lookalike_ticker(view(peers=[Peer("copy", "TKN", None)], **me)).triggered is None


def test_follow_on_funding_has_no_false():
    """Absence of a recorded round is not proof there wasn't one, so this is never False."""
    t = r.follow_on_funding(
        view(
            {
                "traction.follow_on_funding:2026-10-29": {
                    "round": "strategic",
                    "amount_usd": 1500000,
                    "date": "2026-10-29",
                }
            }
        )
    )
    assert t.triggered is True and "$1,500,000" in t.detail
    assert r.follow_on_funding(view()).triggered is None


def test_research_pass_authorities_are_used_when_no_onchain_check():
    note = {
        "text": "...",
        "freeze_authority_off": True,
        "mint_authority": "present",
        "mint_authority_label": "treasury",
    }
    v = view({"token.authorities_note": note})
    assert r.mint_authority_unlabelled(v).triggered is False
    assert r.authorities_safe(v).triggered is True
    unlabelled = view(
        {"token.authorities_note": note | {"mint_authority_label": None}}, treasury_accounts=[B]
    )
    assert r.mint_authority_unlabelled(unlabelled).triggered is True
    # an onchain check beats the research note
    live = view(
        {"token.authorities_note": note, "token.mint": mint(mint_addr=A)}, treasury_accounts=[B]
    )
    assert r.mint_authority_unlabelled(live).triggered is True


def test_derived_repo_only_flags_when_no_original_code():
    mixed = view(
        {"code.repo:o/a": repo(full_name="o/a", fork=True), "code.repo:o/b": repo(full_name="o/b")}
    )
    out = r.repo_is_fork_or_template(mixed)
    assert out.triggered is False and "original repos exist" in out.detail
    templated = view({"code.repo:o/r": repo(), "code.readme:o/r": {"template": True}})
    assert r.repo_is_fork_or_template(templated).triggered is True


def test_low_liquidity_unknown_when_no_pool_is_not_double_counted():
    v = view({"market.dexscreener": {"pool_found": False}})
    assert r.no_market(v).triggered is True
    assert r.low_liquidity(v).triggered is None


def test_newer_evidence_wins():
    old = Item(
        1, "market.liquidity_usd", "check", "market", {"value": 500.0}, "s", NOW - timedelta(days=9)
    )
    new = Item(
        2,
        "market.dexscreener",
        "check",
        "market",
        {"pool_found": True, "liquidity_usd": 50000.0},
        "s",
        NOW,
    )
    v = View(slug="p", ticker="T", launch_date=LAUNCH, now=NOW, items={old.key: old, new.key: new})
    assert r.low_liquidity(v).triggered is False


def test_rule_ids_match_spec():
    spec_red = {
        "repo_young",
        "no_commits_since_launch",
        "repo_is_fork_or_template",
        "single_contributor",
        "founder_not_in_repo",
        "mint_authority_unlabelled",
        "freeze_authority_active",
        "holder_concentration",
        "low_liquidity",
        "deployer_dead_tokens",
        "site_down",
        "runway_short",
        "below_raise_price",
        "budget_increase",
        "incident_recent",
        "lookalike_ticker",
        "no_token_use",
    }
    spec_green = {
        "active_development",
        "multi_contributor",
        "shipped_release",
        "product_live",
        "authorities_safe",
        "doxxed_with_track_record",
        "independent_traction",
        "long_runway",
        "follow_on_funding",
    }
    assert {x.id for x in r.RED} == spec_red and {x.id for x in r.GREEN} == spec_green
    assert {x.id for x in r.INFO} == {"no_market", "mcap_below_treasury"}
    assert all(x.color == "info" for x in r.INFO)


def test_below_raise_price_is_unknown_until_price_per_token_exists():
    v = view(
        {
            "market.dexscreener": {"pool_found": True, "fdv_usd": 1.0},
            "treasury.raised_usd": {"value": 2},
        }
    )
    out = r.below_raise_price(v)
    assert out.triggered is None and out.detail


def test_unlabelled_mint_authority_is_unknown_without_a_treasury_on_file():
    """Red only when a published treasury/multisig exists and the authority isn't it."""
    items = {"token.mint": mint(mint_addr=A)}
    for rule in (r.mint_authority_unlabelled, r.authorities_safe):
        u = rule(view(items))
        assert u.triggered is None and "no published treasury" in u.detail
    t = r.mint_authority_unlabelled(view(items, treasury_accounts=[B]))
    assert t.triggered is True and t.evidence_ids
    assert r.authorities_safe(view(items, treasury_accounts=[B])).triggered is False
    labelled = view({"token.mint": mint(mint_addr=A, label="multisig")})
    assert r.mint_authority_unlabelled(labelled).triggered is False
    assert r.authorities_safe(labelled).triggered is True


def test_shared_launcher_deployer_is_unknown_not_dead_tokens():
    """A launchpad's launcher deploys many teams' tokens; its other mints aren't this team's."""
    items = CASES["deployer_dead_tokens"][0]
    own = r.deployer_dead_tokens(view(items, deployer="D1", peers=[Peer("q", "Q", "D2")]))
    assert own.triggered is True
    shared = r.deployer_dead_tokens(view(items, deployer="D1", peers=[Peer("q", "Q", "D1")]))
    assert shared.triggered is None and "shared launcher" in shared.detail


def test_track_record_unknown_when_commits_not_checked():
    old = {"exists": True, "login": "alice", "created_at": "2018-03-01T00:00:00Z"}
    unchecked = view(
        {
            "team.github_account:alice": old,
            "team.commits_to_project:alice": {"in_any": None},
        }
    )
    assert r.doxxed_with_track_record(unchecked).triggered is None
    missing = view({"team.github_account:alice": old})
    assert r.doxxed_with_track_record(missing).triggered is None
    no = view(
        {
            "team.github_account:alice": old,
            "team.commits_to_project:alice": {"in_any": False},
        }
    )
    assert r.doxxed_with_track_record(no).triggered is False


def test_young_repo_is_unknown_when_the_owner_has_unchecked_repos():
    young = {"code.repo:o/r": repo(created_at="2026-06-20T00:00:00Z")}
    owner = {"code.github_owner:o": {"exists": True, "non_fork": 4}}
    u = r.repo_young(view(young | owner))
    assert u.triggered is None and "3 other public repo(s)" in u.detail
    assert r.repo_young(
        view(young | {"code.github_owner:o": {"exists": True, "non_fork": 1}})
    ).triggered
    assert (
        r.repo_young(view(young)).triggered is True
    )  # no owner listing: the checked repos are all


def test_zero_contributors_is_unknown_not_single():
    """GitHub returns an empty list when it has no stats; a repo with commits has 1+ authors."""
    v = view({"code.contributors:o/r": {"count": 0, "top": []}})
    assert r.single_contributor(v).triggered is None
    assert r.multi_contributor(v).triggered is None


def test_no_token_use_unknown_when_site_unreadable():
    v = view({"token.stated_uses": ({"uses": [], "pages_read": 1, "words": 12}, "claim")})
    assert r.no_token_use(v).triggered is None


def test_futarchy_treasury_counts_as_a_token_use():
    v = view({
        "token.stated_uses": ({"uses": [], "pages_read": 3, "words": 900}, "claim"),
        "treasury.futarchy_dao": {"found": True},
    })  # fmt: skip
    assert r.no_token_use(v).triggered is False
