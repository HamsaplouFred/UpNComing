"""The people's fund: who bought through our swap, what the fund buys, and who gets paid what.

Rules (SPEC.md §1 "Buying and the people's fund"):
  - FUND_SHARE of our swap fees go to the fund (Jupiter pays the whole fee into the fee wallet's
    wrapped-SOL account; every 5 minutes the fee-sweep Worker, web/workers/sweep.ts, pays the
    fund its share);
    every BUY_EVERY_DAYS it buys the tracked tokens held
    by the most different wallets that bought through us, at most TOKEN_CAP of the budget per token.
  - Every PAYOUT_EVERY_DAYS, PAYOUT_SHARE of every token the fund holds is paid out, in those
    tokens, to wallets that bought through us and still hold.
    Score = fee × share still held × min(days held / HOLD_DAYS, 1): full after one payout week.
  - Lifetime payouts to a wallet never exceed PAYOUT_CAP of the fees it paid, so farming payouts by
    paying fees always loses money.

This module only reads the chain and writes plans. The owner sends buys and payouts from the fund
wallet with their own wallet, then records them (`cli fund record`). No private key is ever used.
"""

from __future__ import annotations

import logging
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from collectors.config import Settings
from collectors.http import Http
from collectors.logs import log
from collectors.models import FundPayout, Project, Swap
from collectors.sources.solana import Rpc

logger = logging.getLogger("collectors.fund")

FUND_SHARE = 0.40  # of our swap fees
BUY_EVERY_DAYS = 3
PAYOUT_EVERY_DAYS = 7
PAYOUT_SHARE = 0.50  # of each fund holding, per round
PAYOUT_CAP = 0.50  # lifetime payouts ÷ lifetime fees, per wallet. Must stay below 1.
TOKEN_CAP = 0.20  # most of one round's buy budget that goes to a single token
HOLD_DAYS = 7  # matches PAYOUT_EVERY_DAYS: a buy counts in full after one week held
USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
WSOL = "So11111111111111111111111111111111111111112"
TOKEN_PROGRAMS = (
    "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",  # Token-2022
)
PRICES = "https://api.dexscreener.com/tokens/v1/solana/{mints}"
SIGS_PER_CALL = 1000

assert PAYOUT_CAP < 1, "payouts must stay below fees paid, or farming them pays"


@dataclass(frozen=True)
class Buy:
    wallet: str
    mint: str
    amount: float
    fee_usd: float
    at: datetime


# ---------- pure rules ----------


def scores(
    buys: list[Buy], balances: dict[tuple[str, str], float], now: datetime
) -> dict[str, float]:
    """Each wallet's score: fee × share of what it bought that it still holds × hold factor."""
    bought: dict[tuple[str, str], float] = defaultdict(float)
    for b in buys:
        bought[(b.wallet, b.mint)] += b.amount
    out: dict[str, float] = defaultdict(float)
    for b in buys:
        total = bought[(b.wallet, b.mint)]
        kept = min(1.0, balances.get((b.wallet, b.mint), 0.0) / total) if total > 0 else 0.0
        hold = min(1.0, max(0.0, (now - b.at).total_seconds() / 86400 / HOLD_DAYS))
        out[b.wallet] += b.fee_usd * kept * hold
    return {w: s for w, s in out.items() if s > 0}


def buy_plan(budget_usd: float, holders: dict[str, int]) -> dict[str, float]:
    """Split the budget by how many wallets still hold each token, at most TOKEN_CAP each.
    What the cap leaves over goes to the next tokens; with too few tokens it stays unspent."""
    cap = budget_usd * TOKEN_CAP
    left, open_ = budget_usd, {m: n for m, n in holders.items() if n > 0}
    out: dict[str, float] = {}
    while left > 1e-9 and open_:
        total = sum(open_.values())
        capped = {m for m, n in open_.items() if left * n / total >= cap - out.get(m, 0)}
        if not capped:
            for m, n in open_.items():
                out[m] = out.get(m, 0) + left * n / total
            break
        for m in capped:
            left -= cap - out.get(m, 0)
            out[m] = cap
            del open_[m]
    return {m: round(v, 2) for m, v in out.items() if v > 0}


def payout_plan(
    holdings: dict[str, float],
    prices: dict[str, float],
    wallet_scores: dict[str, float],
    lifetime_fees: dict[str, float],
    paid_before: dict[str, float],
) -> dict[str, dict[str, Any]]:
    """wallet -> {"tokens": {mint: amount}, "value_usd": v}. Unpriced tokens are not paid out,
    because the lifetime limit can't be checked on them."""
    pool = {m: a * PAYOUT_SHARE for m, a in holdings.items() if prices.get(m, 0) > 0 and a > 0}
    pool_usd = sum(a * prices[m] for m, a in pool.items())
    total = sum(wallet_scores.values())
    out: dict[str, dict[str, Any]] = {}
    if pool_usd <= 0 or total <= 0:
        return out
    for wallet, score in wallet_scores.items():
        want = pool_usd * score / total
        room = max(0.0, PAYOUT_CAP * lifetime_fees.get(wallet, 0.0) - paid_before.get(wallet, 0.0))
        scale = min(1.0, room / want) if want > 0 else 0.0
        if scale <= 0:
            continue
        share = score / total * scale
        out[wallet] = {
            "tokens": {m: a * share for m, a in pool.items()},
            "value_usd": round(want * scale, 2),
        }
    return out


# ---------- chain reads ----------


def _token_deltas(tx: dict[str, Any]) -> dict[tuple[str, str], float]:
    """(owner, mint) -> balance change, from a jsonParsed transaction's token balances."""
    meta = tx.get("meta") or {}
    out: dict[tuple[str, str], float] = defaultdict(float)
    for sign, rows in (
        (-1, meta.get("preTokenBalances") or []),
        (1, meta.get("postTokenBalances") or []),
    ):
        for r in rows:
            amt = (r.get("uiTokenAmount") or {}).get("uiAmount") or 0.0
            out[(r.get("owner") or "", r.get("mint") or "")] += sign * amt
    return out


def _account_delta(tx: dict[str, Any], account: str) -> tuple[str, float] | None:
    """(mint, change) of one token account in a transaction."""
    keys = [
        k.get("pubkey") if isinstance(k, dict) else k
        for k in tx["transaction"]["message"]["accountKeys"]
    ]
    if account not in keys:
        return None
    i = keys.index(account)
    meta = tx.get("meta") or {}
    pre = {r["accountIndex"]: r for r in meta.get("preTokenBalances") or []}
    post = {r["accountIndex"]: r for r in meta.get("postTokenBalances") or []}
    row = post.get(i) or pre.get(i)
    if not row:
        return None

    def amt(r: dict[str, Any] | None) -> float:
        return ((r or {}).get("uiTokenAmount") or {}).get("uiAmount") or 0.0

    return row["mint"], amt(post.get(i)) - amt(pre.get(i))


def _sol_delta(tx: dict[str, Any], account: str) -> float | None:
    """Native SOL change of one wallet in a transaction."""
    keys = [
        k.get("pubkey") if isinstance(k, dict) else k
        for k in tx["transaction"]["message"]["accountKeys"]
    ]
    if account not in keys:
        return None
    i, meta = keys.index(account), tx.get("meta") or {}
    pre, post = meta.get("preBalances") or [], meta.get("postBalances") or []
    return (post[i] - pre[i]) / 1e9 if i < len(pre) and i < len(post) else None


def parse_swap(
    tx: dict[str, Any], fee_account: str, tracked: set[str], fund_wallet: bool = False
) -> dict[str, Any] | None:
    """A buy of a tracked token that paid our fee, or None. The buyer is the first signer.
    fee_account is a Jupiter referral token account (old swaps), or, with fund_wallet, the fund
    wallet itself: since 2026-12-09 each swap sends FUND_SHARE of its fee there in plain SOL, so the
    whole fee the buyer paid is that ÷ FUND_SHARE."""
    if (tx.get("meta") or {}).get("err"):
        return None
    keys = tx["transaction"]["message"]["accountKeys"]
    signers = [k["pubkey"] for k in keys if isinstance(k, dict) and k.get("signer")]
    if fund_wallet:
        got = _sol_delta(tx, fee_account)
        fee = (WSOL, got / FUND_SHARE) if got and fee_account not in signers else None
    else:
        fee = _account_delta(tx, fee_account)
    if not signers or not fee or fee[1] <= 0:
        return None
    wallet = signers[0]
    bought = {
        m: d for (o, m), d in _token_deltas(tx).items() if o == wallet and m in tracked and d > 0
    }
    if not bought:
        return None
    mint = max(bought, key=lambda m: bought[m])
    return {
        "wallet": wallet,
        "mint": mint,
        "amount": bought[mint],
        "fee_mint": fee[0],
        "fee_amount": fee[1],
    }


def prices_usd(http: Http, mints: list[str]) -> dict[str, float]:
    """USD price per mint from DexScreener (the deepest Solana pool). Missing = no price."""
    out: dict[str, float] = {USDC: 1.0} if USDC in mints else {}
    rest = [m for m in dict.fromkeys(mints) if m != USDC]
    for i in range(0, len(rest), 30):
        pairs = http.get(PRICES.format(mints=",".join(rest[i : i + 30]))).json() or []
        best: dict[str, tuple[float, float]] = {}
        for p in pairs:
            mint = (p.get("baseToken") or {}).get("address")
            liq = (p.get("liquidity") or {}).get("usd") or 0
            price = float(p.get("priceUsd") or 0)
            if mint and price > 0 and liq > best.get(mint, (-1, 0))[0]:
                best[mint] = (liq, price)
        out |= {m: v[1] for m, v in best.items()}
    return out


def token_balance(rpc: Rpc, owner: str, mint: str) -> float:
    res = rpc.call("getTokenAccountsByOwner", [owner, {"mint": mint}, {"encoding": "jsonParsed"}])
    return sum(
        (a["account"]["data"]["parsed"]["info"]["tokenAmount"].get("uiAmount") or 0.0)
        for a in res.get("value") or []
    )


def wallet_holdings(rpc: Rpc, owner: str) -> dict[str, float]:
    out: dict[str, float] = defaultdict(float)
    for program in TOKEN_PROGRAMS:
        res = rpc.call(
            "getTokenAccountsByOwner", [owner, {"programId": program}, {"encoding": "jsonParsed"}]
        )
        for a in res.get("value") or []:
            info = a["account"]["data"]["parsed"]["info"]
            out[info["mint"]] += info["tokenAmount"].get("uiAmount") or 0.0
    return {m: a for m, a in out.items() if a > 0}


# ---------- jobs ----------


def _fee_accounts(settings: Settings) -> list[str]:
    return [a.strip() for a in (settings.fund_fee_token_accounts or "").split(",") if a.strip()]


def sync_swaps(session: Session, http: Http, rpc: Rpc, settings: Settings) -> int:
    """Record new buys through our swap. Reads each fee account, and the fund wallet, back to the
    newest known swap."""
    accounts = _fee_accounts(settings) + ([settings.fund_wallet] if settings.fund_wallet else [])
    if not accounts:
        return 0  # fund not set up yet: touch nothing, not even the swaps table
    tracked = set(
        session.scalars(
            select(Project.mint_address).where(
                Project.status == "active", Project.mint_address.is_not(None)
            )
        ).all()
    )
    known = set(session.scalars(select(Swap.signature)).all())
    new: list[dict[str, Any]] = []
    for account in accounts:
        sigs = rpc.call("getSignaturesForAddress", [account, {"limit": SIGS_PER_CALL}]) or []
        for s in sigs:
            if s["signature"] in known or s.get("err"):
                continue
            tx = rpc.call(
                "getTransaction",
                [s["signature"], {"encoding": "jsonParsed", "maxSupportedTransactionVersion": 1}],
            )
            row = parse_swap(tx or {}, account, tracked, account == settings.fund_wallet)
            if row:
                at = datetime.fromtimestamp(
                    s.get("blockTime") or (tx or {}).get("blockTime") or 0, UTC
                )
                new.append(row | {"signature": s["signature"], "at": at})
            known.add(s["signature"])
    if not new:
        return 0
    prices = prices_usd(http, [r["fee_mint"] for r in new])
    for r in new:
        price = prices.get(r["fee_mint"])
        session.add(Swap(**r, fee_usd=r["fee_amount"] * price if price else None))
    session.commit()
    log(logger, "recorded swaps", count=len(new))
    return len(new)


def plan_round(
    session: Session, http: Http, rpc: Rpc, settings: Settings, now: datetime | None = None
) -> dict[str, Any]:
    """This run's buy list (fees of the last BUY_EVERY_DAYS) and, once a week, the payout list,
    as JSON for the owner to act on and then record."""
    now = now or datetime.now(UTC)
    if not settings.fund_wallet:
        raise ValueError("set FUND_WALLET to plan a round")
    last = session.scalar(select(func.max(FundPayout.sent_at)))
    rows = session.scalars(select(Swap)).all()

    def aware(dt: datetime) -> datetime:
        return dt if dt.tzinfo else dt.replace(tzinfo=UTC)

    # shortcut: the buy window is the last BUY_EVERY_DAYS, not "since the last buy" (buys aren't
    # recorded); run the plan every 3 days, or add a fund_buys table if runs get skipped.
    since = now - timedelta(days=BUY_EVERY_DAYS)
    period_fees = sum(r.fee_usd or 0 for r in rows if since < aware(r.at) <= now)
    payouts_due = last is None or now - aware(last) >= timedelta(days=PAYOUT_EVERY_DAYS)
    buys = [Buy(r.wallet, r.mint, r.amount, r.fee_usd or 0, aware(r.at)) for r in rows]
    balances = {(w, m): token_balance(rpc, w, m) for w, m in {(b.wallet, b.mint) for b in buys}}
    holders: dict[str, int] = defaultdict(int)
    for (_, m), bal in balances.items():
        if bal > 0:
            holders[m] += 1
    lifetime: dict[str, float] = defaultdict(float)
    for b in buys:
        lifetime[b.wallet] += b.fee_usd
    paid = dict(
        session.execute(
            select(FundPayout.wallet, func.sum(FundPayout.value_usd)).group_by(FundPayout.wallet)
        ).all()
    )
    holdings = wallet_holdings(rpc, settings.fund_wallet)
    prices = prices_usd(http, list(holdings))
    budget = period_fees * FUND_SHARE
    return {
        "round": now.strftime("%G-W%V"),
        "planned_at": now.isoformat(),
        "period_fees_usd": round(period_fees, 2),
        # The fund's share of the period's fees; the fee sweep has already paid it in.
        "fund_budget_usd": round(budget, 2),
        "buy": buy_plan(budget, dict(holders)),
        "holders": dict(holders),
        "fund_holdings": holdings,
        "payouts_due": payouts_due,
        "payouts": payout_plan(holdings, prices, scores(buys, balances, now), lifetime, paid)
        if payouts_due
        else {},
    }


def record_round(session: Session, plan: dict[str, Any], sent_at: datetime | None = None) -> int:
    """Store the payouts of a plan once the owner has sent them. A round is recorded once."""
    if session.scalar(select(FundPayout.id).where(FundPayout.round == plan["round"]).limit(1)):
        raise ValueError(f"round {plan['round']} is already recorded")
    when = sent_at or datetime.now(UTC)
    for wallet, p in plan["payouts"].items():
        session.add(
            FundPayout(
                round=plan["round"],
                wallet=wallet,
                value_usd=p["value_usd"],
                tokens=p["tokens"],
                sent_at=when,
            )
        )
    session.commit()
    return len(plan["payouts"])
