"""2f. Treasury and runway.

Two sources, kept apart:
- CLAIMS: company-reported treasury, monthly limit and runway from `seeds/editorial.yaml`
  (`treasury_claims`), entered by an editor with a source URL. metadao.fi itself is never fetched
  (its terms forbid automated access).
- CHECKS: onchain balances of accounts labelled `treasury` or `multisig` in `known_accounts`
  (SOL and USDC/USDT). When a monthly limit is known, runway = stablecoins / monthly limit,
  stored as a computed check alongside the claim, never replacing it.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select

from collectors.editorial import editorial
from collectors.evidence import latest_values
from collectors.models import KnownAccount, Project, TreasurySnapshot
from collectors.sources.base import Collector, Context, Skip, round_sig
from collectors.sources.solana import STABLECOINS, Rpc, RpcError, explorer_url, rpc_url

NAME = "treasury"


def stable_balances(results: dict[str, Any]) -> dict[str, float]:
    """results: {symbol: getTokenAccountsByOwner result}. Sums uiAmountString per stablecoin."""
    out: dict[str, float] = {}
    for symbol, res in results.items():
        total = 0.0
        for acct in (res or {}).get("value") or []:
            amt = acct["account"]["data"]["parsed"]["info"]["tokenAmount"]
            total += float(amt.get("uiAmountString") or 0)
        out[symbol] = total
    return out


def token_accounts(rpc: Rpc, owner: str, mint: str) -> dict[str, Any]:
    """An owner's accounts for one mint. A mint that no longer exists onchain (Solana's legacy USDT
    mint returns "could not find mint") means none are held, not a failed check."""
    try:
        return rpc.call(
            "getTokenAccountsByOwner", [owner, {"mint": mint}, {"encoding": "jsonParsed"}]
        )
    except RpcError as e:
        if "could not find mint" in str(e):
            return {"value": []}
        raise


def latest_monthly_limit(
    claims: list[Any], budget_values: dict[str, dict[str, Any]]
) -> tuple[float, str] | None:
    """Most recent monthly limit from a passed budget proposal or a treasury claim."""
    candidates: list[tuple[str, float, str]] = []
    for c in claims:
        if c.monthly_limit_usd:
            candidates.append((c.as_of.isoformat(), c.monthly_limit_usd, str(c.source_url)))
    for v in budget_values.values():
        eff = v.get("effect") or {}
        if (
            v.get("outcome") == "passed"
            and eff.get("type") == "budget_change"
            and eff.get("to_usd")
        ):
            candidates.append((v.get("decided_at") or "", eff["to_usd"], v.get("source_url", "")))
    if not candidates:
        return None
    candidates.sort(key=lambda c: c[0])
    _, limit, source = candidates[-1]
    return limit, source


class TreasuryCollector(Collector):
    name = NAME

    def collect(self, ctx: Context, project: Project) -> None:
        claims = editorial().for_project("treasury_claims", project.slug)
        accounts = ctx.session.scalars(
            select(KnownAccount).where(
                KnownAccount.project_id == project.id,
                KnownAccount.label.in_(("treasury", "multisig")),
            )
        ).all()
        if not claims and not accounts:
            raise Skip("no treasury claim or labelled treasury account")

        for c in claims:
            at = datetime(c.as_of.year, c.as_of.month, c.as_of.day, tzinfo=UTC)
            ctx.record(
                project,
                kind="claim",
                category="treasury",
                key=f"treasury.claim:{c.as_of}",
                value={
                    "as_of": c.as_of.isoformat(),
                    "treasury_usd": c.treasury_usd,
                    "monthly_limit_usd": c.monthly_limit_usd,
                    "runway_months": c.runway_months,
                    "company_reported": True,
                },
                source_url=str(c.source_url),
                collector=NAME,
            )
            snap = ctx.session.get(TreasurySnapshot, (project.id, at)) or TreasurySnapshot(
                project_id=project.id, ts=at
            )
            snap.treasury_usd, snap.monthly_limit_usd = c.treasury_usd, c.monthly_limit_usd
            snap.runway_months, snap.runway_is_company_reported = c.runway_months, True
            snap.source_url = str(c.source_url)
            ctx.session.merge(snap)

        if not accounts:
            return
        url = rpc_url(ctx.settings)
        if not url:
            raise Skip("treasury accounts labelled but no RPC configured")
        rpc = Rpc(ctx.http, url)
        stable_total = 0.0
        for acct in accounts:
            lamports = rpc.call("getBalance", [acct.address])["value"]
            per_coin = {
                symbol: token_accounts(rpc, acct.address, mint)
                for mint, symbol in STABLECOINS.items()
            }
            bal = stable_balances(per_coin)
            stable = sum(bal.values())
            stable_total += stable
            ctx.record(
                project,
                kind="check",
                category="treasury",
                key=f"treasury.onchain:{acct.address}",
                value={
                    "label": acct.label,
                    "sol": round_sig(lamports / 1e9, 3),
                    **{k.lower(): round_sig(v, 3) for k, v in bal.items()},
                    "stable_usd": round_sig(stable, 3),
                },
                source_url=explorer_url(acct.address),
                collector=NAME,
            )

        limit = latest_monthly_limit(
            claims, latest_values(ctx.session, project.id, "treasury.proposal:")
        )
        snap = ctx.session.get(TreasurySnapshot, (project.id, ctx.hour)) or TreasurySnapshot(
            project_id=project.id, ts=ctx.hour
        )
        snap.treasury_usd = stable_total
        snap.runway_is_company_reported = False
        snap.source_url = explorer_url(accounts[0].address)
        if limit:
            monthly, limit_source = limit
            runway = round(stable_total / monthly, 1)
            snap.monthly_limit_usd, snap.runway_months = monthly, runway
            ctx.record(
                project,
                kind="check",
                category="treasury",
                key="treasury.runway_computed",
                value={
                    "stable_usd": round_sig(stable_total, 3),
                    "monthly_limit_usd": monthly,
                    "monthly_limit_source": limit_source,
                    "runway_months": runway,
                    "note": "stablecoins only; SOL and other tokens not counted",
                },
                source_url=explorer_url(accounts[0].address),
                collector=NAME,
            )
        ctx.session.merge(snap)
