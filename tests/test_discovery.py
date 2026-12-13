"""Discovery: new MetaDAO, Star and X-lead tokens become hidden 'discovered' projects, offline."""

import base64

from sqlalchemy import select

from collectors.discovery import STAR_LAUNCHER, discover, metadata_address, parse_metadata
from collectors.models import Evidence, Project
from collectors.seed import load_seeds
from tests.conftest import SEEDS
from tests.fakes import FakeHttp

NEW_META = "NewMetaMint1111111111111111111111111111meta"
NEW_STAR = "7zHBz4BEUyZ3PYkCdS44j6kZ9fShbZxf3wzpX1tuRkKp"
URI = "https://gateway.example.com/light.json"


def _metadata_account(name: str, symbol: str, uri: str) -> str:
    def s(x: str) -> bytes:
        return len(x).to_bytes(4, "little") + x.encode()

    return base64.b64encode(b"\x04" + b"\x00" * 64 + s(name) + s(symbol) + s(uri)).decode()


def test_metadata_address_matches_chain():
    # checked against mainnet on 4 Dec 2026
    assert metadata_address(NEW_STAR) == "EJ8xWXMrx64AuhhkNVBimfvC6dDXsn1Uwptgn2UaoDoT"
    raw = base64.b64decode(_metadata_account("Light Group", "LIGHT", URI))
    assert parse_metadata(raw) == {"name": "Light Group", "symbol": "LIGHT", "uri": URI}


def _pools(url, _body, liquidity=5_000):
    """DexScreener /tokens/v1: one Solana pool for every mint asked about."""
    mints = url.rsplit("/", 1)[-1].split(",")
    pair = {"chainId": "solana", "dexId": "meteora", "liquidity": {"usd": liquidity}}
    return [{**pair, "baseToken": {"address": m}} for m in mints]


def _http(known_meta_mint: str) -> FakeHttp:
    http = FakeHttp()

    def pool(mint):
        return {
            "attributes": {"address": "Pool" + mint[:4]},
            "relationships": {"base_token": {"data": {"id": f"solana_{mint}"}}},
        }

    http.route(
        "https://api.geckoterminal.com/",
        lambda url, _: {"data": [pool(known_meta_mint), pool(NEW_META)]},
    )

    def rpc(url, body):
        method, params = body["method"], body["params"]
        if method == "getSignaturesForAddress":
            assert params[0] == STAR_LAUNCHER
            return {"result": [{"signature": "sig1", "err": None}]}
        if method == "getTransaction":
            ix = {"parsed": {"type": "initializeMint2", "info": {"mint": NEW_STAR}}}
            return {"result": {"meta": {"innerInstructions": [{"instructions": [ix]}]}}}
        if params[0] == metadata_address(NEW_STAR):
            data = _metadata_account("Light Group", "LIGHT", URI)
            return {"result": {"value": {"data": [data, "base64"]}}}
        return {"result": {"value": None}}

    http.route("https://api.mainnet-beta.solana.com", rpc)
    http.route("https://api.dexscreener.com/tokens/v1/solana/", _pools)
    http.add_get(
        URI,
        200,
        {
            "description": "A studio",
            "website": "https://light.example.com",
            "twitter": "https://x.com/lightgroup",
        },
    )
    return http


def test_discover_adds_hidden_projects_once(session):
    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    session.commit()
    known = session.scalar(select(Project.mint_address).where(Project.slug == "umbra"))
    http = _http(known)
    new, failed = discover(session, http=http)
    assert failed == []
    assert sorted(new) == ["light-7zhbz4be", "new-newmetam"]
    light = session.scalar(select(Project).where(Project.slug == "light-7zhbz4be"))
    assert (light.status, light.name, light.ticker) == ("discovered", "Light Group", "LIGHT")
    assert (light.website_url, light.x_handle) == ("https://light.example.com", "lightgroup")
    row = session.scalar(select(Evidence).where(Evidence.project_id == light.id))
    assert (row.key, row.source_url) == ("token.discovered", "https://explorer.solana.com/tx/sig1")
    assert discover(session, http=http) == ([], [])  # nothing new the second time


def test_one_source_down_does_not_stop_the_other(session):
    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    session.commit()
    http = _http("x")
    http.route("https://api.geckoterminal.com/", lambda url, _: "not json {")
    new, failed = discover(session, http=http)
    assert new == ["light-7zhbz4be"] and failed[0].startswith("metadao:")


def test_x_lead_becomes_hidden_independent_project(session):
    from datetime import UTC, datetime

    from collectors.models import Lead

    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    now = datetime.now(UTC)
    session.add(
        Lead(key="$SOLO", label="$SOLO", names=["Solo"], tickers=["SOLO"], posts=3, accounts=3,
             signals=1, max_followers=None, topics={}, examples=[], first_seen=now, last_seen=now,
             updated_at=now)
    )  # fmt: skip
    session.commit()
    http = _http("x")
    http.route("https://api.geckoterminal.com/", lambda url, _: {"data": []})
    real = "So1oMint11111111111111111111111111111111111"

    def pair(mint, symbol, liq, chain="solana", info=True):
        return {"chainId": chain, "dexId": "raydium", "url": f"https://dexscreener.com/solana/{mint}",
                "baseToken": {"address": mint, "symbol": symbol}, "liquidity": {"usd": liq},
                "info": {"websites": [{"url": "https://s.example"}]} if info else {}}  # fmt: skip

    http.route(
        "https://api.dexscreener.com/latest/dex/search",
        lambda url, _: {"pairs": [
            pair(real, "SOLO", 50_000),
            pair("Copycat111111111111111111111111111111111111", "SOLO", 900_000, info=False),
            pair("Thin1111111111111111111111111111111111111111", "SOLO", 500),
            pair("0xbase", "SOLO", 1_000_000, chain="base"),
        ]},
    )  # fmt: skip
    new, failed = discover(session, http=http)
    assert failed == []
    solo = session.scalar(select(Project).where(Project.mint_address == real))
    assert solo is not None and solo.status == "discovered" and solo.slug in new
    assert len([s for s in new if s != "light-7zhbz4be"]) == 1  # copycat/thin/Base skipped


def test_no_network_call_while_a_transaction_is_open(session):
    """Neon kills transactions left idle during slow network calls (the hourly job timed out)."""
    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    session.commit()
    http = _http("x")
    open_during: list[str] = []
    for name in ("get", "post_json"):
        real = getattr(http, name)

        def spy(url, *a, _real=real, **kw):
            if session.in_transaction():
                open_during.append(url)
            return _real(url, *a, **kw)

        setattr(http, name, spy)
    new, _ = discover(session, http=http)
    assert new and open_during == []


def test_tokens_without_a_pool_are_skipped(session):
    """Only tradeable tokens get in: no pool, or an empty one, means not yet."""
    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    session.commit()
    http = _http("x")
    http.route(
        "https://api.dexscreener.com/tokens/v1/solana/",
        lambda url, body: [p for p in _pools(url, body) if p["baseToken"]["address"] == NEW_META]
        + [{**p, "liquidity": {"usd": 0}} for p in _pools(url, body)
           if p["baseToken"]["address"] == NEW_STAR],
    )  # fmt: skip
    new, failed = discover(session, http=http)
    assert failed == [] and new == ["new-newmetam"]  # Star token's pool is empty


def test_pool_check_down_adds_nothing(session):
    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    session.commit()
    http = _http("x")
    http.route("https://api.dexscreener.com/tokens/v1/solana/", lambda url, _: {"oops": 1})
    new, failed = discover(session, http=http)
    assert new == [] and failed[0].startswith("pool check:")
