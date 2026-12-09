"""People's fund: scoring, buy split, payout limit, reading our swaps from the chain (offline)."""

import random
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from collectors import fund
from collectors.config import Settings
from collectors.fund import Buy, buy_plan, parse_swap, payout_plan, record_round, scores
from collectors.models import FundPayout, Swap
from collectors.seed import load_seeds
from collectors.sources.solana import Rpc
from tests.conftest import SEEDS
from tests.fakes import FakeHttp

NOW = datetime(2026, 12, 31, tzinfo=UTC)
OLD = NOW - timedelta(days=40)


def test_score_counts_only_what_is_still_held_and_is_full_after_one_payout_week():
    buys = [
        Buy("holder", "A", 100, 10.0, OLD),
        Buy("seller", "A", 100, 10.0, OLD),
        Buy("half", "A", 100, 10.0, OLD),
        Buy("new", "A", 100, 10.0, NOW - timedelta(days=3.5)),
    ]
    bal = {("holder", "A"): 100, ("seller", "A"): 0, ("half", "A"): 50, ("new", "A"): 100}
    s = scores(buys, bal, NOW)
    assert s == {"holder": 10.0, "half": 5.0, "new": 5.0}  # the seller scores nothing


def test_buy_plan_caps_each_token_at_a_fifth():
    plan = buy_plan(1000, {f"T{i}": n for i, n in enumerate([50, 10, 10, 10, 10, 10])})
    assert plan["T0"] == 200  # would be 500 uncapped
    assert all(v <= 200 for v in plan.values())
    assert sum(plan.values()) == pytest.approx(1000)
    # with only two tokens, each is capped and the rest stays unspent in the fund
    assert buy_plan(1000, {"A": 3, "B": 1}) == {"A": 200, "B": 200}


def test_payout_respects_lifetime_limit_and_skips_unpriced_tokens():
    plan = payout_plan(
        holdings={"A": 1000, "NOPRICE": 5},
        prices={"A": 1.0},
        wallet_scores={"big": 90, "small": 10},
        lifetime_fees={"big": 100, "small": 1000},
        paid_before={"big": 20},
    )
    # pool is 500 USD of A. "big" wants 450 but may only reach 50% of 100 fees, minus 20 paid = 30
    assert plan["big"]["value_usd"] == 30 and plan["big"]["tokens"] == {"A": pytest.approx(30)}
    assert plan["small"]["value_usd"] == 50
    assert "NOPRICE" not in plan["small"]["tokens"]


def test_paying_fees_to_farm_payouts_never_pays():
    rng = random.Random(7)
    for _ in range(300):
        fees = {f"w{i}": rng.uniform(0.01, 1000) for i in range(rng.randint(1, 6))}
        paid = {w: 0.0 for w in fees}
        for _round in range(5):
            plan = payout_plan(
                {"A": rng.uniform(0, 1e6)}, {"A": rng.uniform(0.01, 10)},
                {w: rng.uniform(0, 1) * f for w, f in fees.items()}, fees, paid,
            )  # fmt: skip
            for w, p in plan.items():
                paid[w] += p["value_usd"]
        assert all(paid[w] <= fees[w] * fund.PAYOUT_CAP + 0.01 for w in fees)


FEE_ACCT = "FeeAcct1111111111111111111111111111111111111"
BUYER = "Buyer11111111111111111111111111111111111111"


def _tx(mint: str, bought: float, fee: float, err=None):
    def bal(i, owner, m, amt):
        return {"accountIndex": i, "owner": owner, "mint": m, "uiTokenAmount": {"uiAmount": amt}}

    return {
        "blockTime": int(OLD.timestamp()),
        "meta": {
            "err": err,
            "preTokenBalances": [bal(2, "Jup", fund.WSOL, 1.0), bal(3, BUYER, mint, 0.0)],
            "postTokenBalances": [bal(2, "Jup", fund.WSOL, 1.0 + fee), bal(3, BUYER, mint, bought)],
        },
        "transaction": {"message": {"accountKeys": [
            {"pubkey": BUYER, "signer": True}, {"pubkey": "Pool", "signer": False},
            {"pubkey": FEE_ACCT, "signer": False}, {"pubkey": "BuyerAta", "signer": False},
        ]}},
    }  # fmt: skip


def test_parse_swap_reads_buyer_token_and_fee():
    row = parse_swap(_tx("MintA", 500, 0.01), FEE_ACCT, {"MintA"})
    assert row == {
        "wallet": BUYER,
        "mint": "MintA",
        "amount": 500,
        "fee_mint": fund.WSOL,
        "fee_amount": pytest.approx(0.01),
    }
    assert parse_swap(_tx("Other", 500, 0.01), FEE_ACCT, {"MintA"}) is None  # not a tracked token
    assert parse_swap(_tx("MintA", 500, 0.01, err={"x": 1}), FEE_ACCT, {"MintA"}) is None
    assert parse_swap(_tx("MintA", 500, 0.0), FEE_ACCT, {"MintA"}) is None  # we earned no fee


def test_parse_swap_reads_the_fee_paid_into_the_fund_wallet():
    tx = _tx("MintA", 500, 0.0)
    tx["meta"] |= {"preBalances": [10**9, 0, 0, 0], "postBalances": [0, 0, 2_000_000, 0]}
    row = parse_swap(tx, FEE_ACCT, {"MintA"}, fund_wallet=True)
    assert row and row["fee_mint"] == fund.WSOL
    assert row["fee_amount"] == pytest.approx(0.005)  # the fund's 0.002 SOL is 40% of the fee
    # the fund paying out from itself is not a buy
    tx["transaction"]["message"]["accountKeys"][2]["signer"] = True
    assert parse_swap(tx, FEE_ACCT, {"MintA"}, fund_wallet=True) is None


def test_sync_plan_and_record_a_round(session):
    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    session.commit()
    from collectors.models import Project

    mint = session.scalar(select(Project.mint_address).where(Project.slug == "umbra"))
    http = FakeHttp()
    fund_wallet = "Fund111111111111111111111111111111111111111"

    def rpc(url, body):
        method, params = body["method"], body["params"]
        if method == "getSignaturesForAddress":
            return {"result": [{"signature": "s1", "err": None, "blockTime": int(OLD.timestamp())}]}
        if method == "getTransaction":
            return {"result": _tx(mint, 500, 0.1)}
        if method == "getTokenAccountsByOwner":
            if params[1].get("programId") == fund.TOKEN_PROGRAMS[1]:
                return {"result": {"value": []}}  # nothing under Token-2022
            owner = params[0]
            if owner == BUYER:
                amt = 500.0
                m = mint
            else:
                amt, m = 1000.0, mint
            info = {"mint": m, "tokenAmount": {"uiAmount": amt}}
            return {"result": {"value": [{"account": {"data": {"parsed": {"info": info}}}}]}}
        raise AssertionError(method)

    http.route("https://api.mainnet-beta.solana.com", rpc)

    def prices(url, _):
        return [
            {"baseToken": {"address": fund.WSOL}, "priceUsd": "200", "liquidity": {"usd": 1e7}},
            {"baseToken": {"address": mint}, "priceUsd": "0.01", "liquidity": {"usd": 1e5}},
        ]

    http.route("https://api.dexscreener.com/tokens/v1/solana/", prices)
    settings = Settings(fund_fee_token_accounts=FEE_ACCT, fund_wallet=fund_wallet)
    r = Rpc(http, "https://api.mainnet-beta.solana.com")

    assert fund.sync_swaps(session, http, r, settings) == 1
    assert fund.sync_swaps(session, http, r, settings) == 0  # already recorded
    swap = session.scalar(select(Swap))
    assert (swap.wallet, swap.mint, swap.fee_usd) == (BUYER, mint, pytest.approx(20.0))

    buy_run = fund.plan_round(session, http, r, settings, now=OLD + timedelta(days=1))
    assert buy_run["fund_budget_usd"] == 8.0  # 40% of 20 USD of fees in the last 3 days
    plan = fund.plan_round(session, http, r, settings, now=NOW)
    assert plan["fund_budget_usd"] == 0.0  # that fee is older than 3 days
    assert plan["round"] == "2026-W53" and plan["payouts_due"]
    assert plan["holders"] == {mint: 1}
    # fund holds 1000 tokens ($10); half ($5) is paid out, under the buyer's $10 limit
    assert plan["payouts"][BUYER]["value_usd"] == 5.0
    assert record_round(session, plan, sent_at=NOW) == 1
    assert session.scalar(select(FundPayout.value_usd)) == 5.0
    with pytest.raises(ValueError):
        record_round(session, plan)  # a round is recorded once
    soon = fund.plan_round(session, http, r, settings, now=NOW + timedelta(days=2))
    assert not soon["payouts_due"] and soon["payouts"] == {}  # payouts are weekly
