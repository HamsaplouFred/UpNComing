"""Derived facts shared by the flag rules and the coverage score.

Each returns a `Metric`: the value (None = Unknown), the evidence ids it rests on, and a short note.
When live collectors and the research-pass backfill both have a value, the most recently checked
one wins.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

from collectors.flags.view import Item, View


@dataclass(frozen=True)
class Metric:
    value: Any
    ids: list[int] = field(default_factory=list)
    note: str = ""

    @property
    def known(self) -> bool:
        return self.value is not None


UNKNOWN = Metric(None)


def _newest(*items: Item | None) -> Item | None:
    present = [i for i in items if i is not None]
    return max(present, key=lambda i: (i.checked, i.id)) if present else None


def _dt(s: str | None) -> datetime | None:
    if not s:
        return None
    d = datetime.fromisoformat(s.replace("Z", "+00:00"))
    return d if d.tzinfo else d.replace(tzinfo=UTC)


# --- market ---


def pool_found(v: View) -> Metric:
    dex = v.get("market.dexscreener")
    if dex is not None:
        return Metric(bool(dex.value.get("pool_found")), [dex.id])
    backfill = v.get("market.liquidity_usd")
    if backfill is not None:  # research pass found a market
        return Metric(True, [backfill.id], "research pass")
    return UNKNOWN


def liquidity(v: View) -> Metric:
    item = _newest(v.get("market.dexscreener"), v.get("market.liquidity_usd"))
    if item is None:
        return UNKNOWN
    if item.key == "market.dexscreener":
        if not item.value.get("pool_found"):
            return Metric(None, [item.id], "no DEX pool")
        return Metric(item.value.get("liquidity_usd"), [item.id])
    return Metric(item.value.get("value"), [item.id], "research pass")


def fdv(v: View) -> Metric:
    dex = v.get("market.dexscreener")
    if dex is not None and dex.value.get("fdv_usd") is not None:
        return Metric(dex.value["fdv_usd"], [dex.id], "FDV (DexScreener)")
    val = v.get("market.valuation_usd")
    if val is not None:
        return Metric(val.value.get("value"), [val.id], "valuation (research pass)")
    return UNKNOWN


def holders(v: View) -> Metric:
    item = v.get("market.holder_count")
    if item is None or item.value.get("value") is None:
        return UNKNOWN
    return Metric(item.value["value"], [item.id])


def raised(v: View) -> Metric:
    ev = v.get("treasury.raised_usd")
    if v.raised_usd is None and ev is None:
        return UNKNOWN
    return Metric(
        v.raised_usd if v.raised_usd is not None else ev.value.get("value"), [ev.id] if ev else []
    )


# --- treasury ---


def treasury_stable_usd(v: View) -> Metric:
    # shortcut: counts stablecoins only and ignores SOL held, so it understates the treasury;
    # upgrade when a SOL price source is added.
    items = v.prefix("treasury.onchain:")
    if not items:
        return UNKNOWN
    return Metric(sum(i.value.get("stable_usd") or 0 for i in items), [i.id for i in items])


def runway(v: View) -> Metric:
    """Months of runway. A computed onchain figure beats a company claim; otherwise the newest
    claim. `note` says whether it is company-reported."""
    computed = v.get("treasury.runway_computed")
    if computed is not None and computed.value.get("runway_months") is not None:
        return Metric(
            computed.value["runway_months"], [computed.id], "computed from onchain balances"
        )
    claims = [i for i in v.prefix("treasury.claim:") if i.value.get("runway_months") is not None]
    backfill = v.get("treasury.runway_months")
    item = _newest(*claims, backfill)
    if item is None:
        return UNKNOWN
    months = item.value.get("runway_months", item.value.get("value"))
    reported = item.kind == "claim"
    return Metric(months, [item.id], "company-reported" if reported else "")


def budget_changes(v: View) -> list[Item]:
    return [
        i
        for i in v.prefix("treasury.proposal:")
        if i.value.get("outcome") == "passed"
        and (i.value.get("effect") or {}).get("type") == "budget_change"
    ]


# --- token safety ---


def authorities(v: View) -> Metric:
    """{"freeze_off": bool|None, "mint": "revoked"|"present"|None, "mint_label": str|None,
    "mint_is_pda": bool|None}. Live onchain evidence beats the research-pass note."""
    live = v.get("token.mint")
    if live is not None and live.value.get("exists"):
        mint = live.value["mint_authority"]
        freeze = live.value["freeze_authority"]
        return Metric(
            {
                "freeze_off": freeze["address"] is None,
                "mint": "revoked" if mint["address"] is None else "present",
                "mint_label": mint.get("label"),
                "mint_is_pda": mint.get("is_pda"),
                "mint_address": mint["address"],
                "freeze_address": freeze["address"],
            },
            [live.id],
            "onchain",
        )
    note = v.get("token.authorities_note")
    if note is not None and "freeze_authority_off" in note.value:
        return Metric(
            {
                "freeze_off": note.value.get("freeze_authority_off"),
                "mint": note.value.get("mint_authority"),
                "mint_label": note.value.get("mint_authority_label"),
                "mint_is_pda": None,
                "mint_address": None,
                "freeze_address": None,
            },
            [note.id],
            "research pass",
        )
    return UNKNOWN


def mint_matched(a: Metric, v: View) -> bool | None:
    """Is the mint authority revoked or a labelled treasury/multisig? None when it is present and
    unlabelled but no treasury or multisig is on file to compare with: missing data, not a miss."""
    if a.value["mint"] == "revoked" or a.value["mint_label"] in ("treasury", "multisig"):
        return True
    return False if v.treasury_accounts else None


def incidents(v: View) -> list[Item]:
    return v.prefix("incident:")


def recent_incidents(v: View, days: int = 180) -> list[Item]:
    cutoff = (v.now - timedelta(days=days)).date().isoformat()
    return [i for i in incidents(v) if (i.value.get("date") or "") >= cutoff]


# --- code ---


def live_repos(v: View) -> list[Item]:
    return [i for i in v.prefix("code.repo:") if i.value.get("exists")]


def unchecked_repos(v: View) -> int:
    """Non-fork repos an owner lists that we have no repo check for (0 = every one checked)."""
    checked: dict[str, int] = {}
    for r in live_repos(v):
        if not r.value.get("fork"):
            owner = r.value["full_name"].split("/")[0].lower()
            checked[owner] = checked.get(owner, 0) + 1
    missing = 0
    for o in v.prefix("code.github_owner:"):
        if o.value.get("exists"):
            name = o.key.split(":", 1)[1].lower()
            missing += max(0, (o.value.get("non_fork") or 0) - checked.get(name, 0))
    return missing


def pushed_last_30d(v: View) -> Metric:
    """How many public non-fork repos were pushed in the last 30 days."""
    counts: list[tuple[int, list[int]]] = []
    repos = [r for r in live_repos(v) if not r.value.get("fork")]
    if repos:
        cutoff = v.now - timedelta(days=30)
        recent = [
            r
            for r in repos
            if (_dt(r.value.get("pushed_at")) or datetime.min.replace(tzinfo=UTC)) >= cutoff
        ]
        counts.append((len(recent), [r.id for r in repos]))
    for owner in v.prefix("code.github_owner:"):
        if owner.value.get("exists"):
            counts.append((owner.value.get("non_fork_pushed_30d") or 0, [owner.id]))
    summary = v.get("code.summary")
    if summary is not None and summary.value.get("pushed_30d") is not None:
        counts.append((summary.value["pushed_30d"], [summary.id]))
    if not counts:
        return UNKNOWN
    best = max(counts, key=lambda c: c[0])
    return Metric(best[0], best[1])


def public_code(v: View) -> Metric:
    """Number of public non-fork repos known (0 = we looked and found none)."""
    known: list[tuple[int, list[int]]] = []
    repos = [r for r in live_repos(v) if not r.value.get("fork")]
    if repos:
        known.append((len(repos), [r.id for r in repos]))
    for owner in v.prefix("code.github_owner:"):
        known.append(
            (owner.value.get("non_fork", 0) if owner.value.get("exists") else 0, [owner.id])
        )
    summary = v.get("code.summary")
    if summary is not None and summary.value.get("non_fork_repos") is not None:
        known.append((summary.value["non_fork_repos"], [summary.id]))
    if not known:
        return UNKNOWN
    best = max(known, key=lambda c: c[0])
    return Metric(best[0], best[1])


def max_contributors(v: View) -> Metric:
    # A repo with commits has at least one contributor; 0 means GitHub returned no list.
    items = [i for i in v.prefix("code.contributors:") if i.value.get("count")]
    if not items:
        return UNKNOWN
    best = max(items, key=lambda i: i.value.get("count", 0))
    return Metric(best.value.get("count", 0), [i.id for i in items])


def shipping(v: View) -> Metric:
    """Independently verifiable shipping: a live App Store listing, or a dated GitHub release in the
    last 180 days. Value: list of short descriptions (empty = looked, found none)."""
    found: list[str] = []
    ids: list[int] = []
    looked = False
    for app in v.prefix("traction.app_store:"):
        looked = True
        if app.value.get("found"):
            found.append(f"App Store: {app.value.get('name')} v{app.value.get('version')}")
            ids.append(app.id)
    cutoff = v.now - timedelta(days=180)
    for rel in v.prefix("code.releases:"):
        looked = True
        latest = rel.value.get("latest") or {}
        published = _dt(latest.get("published_at"))
        if published and published >= cutoff:
            found.append(f"GitHub release {latest.get('tag')} ({published.date().isoformat()})")
            ids.append(rel.id)
    if not looked:
        return UNKNOWN
    return Metric(found, ids)


# --- traction ---


def traction(v: View) -> Metric:
    """0-2 strength of usage evidence, with what it rests on.

    2 = an independent source reports usage or revenue;
    1 = company-reported usage only, or weak signals."""
    best, ids, notes = 0, [], []
    for tvl in v.prefix("traction.defillama_tvl:"):
        if (tvl.value.get("tvl_usd") or 0) > 0:
            best, ids, notes = (
                2,
                [*ids, tvl.id],
                [*notes, f"DefiLlama TVL ${tvl.value['tvl_usd']:,.0f}"],
            )
    for rev in v.prefix("traction.defillama_revenue:"):
        if (rev.value.get("revenue_all_time_usd") or 0) > 0:
            best, ids, notes = 2, [*ids, rev.id], [*notes, "DefiLlama revenue"]
    summary = v.get("traction.summary")
    if summary is not None:
        strength = summary.value.get("research_strength")
        if summary.kind == "claim":
            strength = min(strength if strength is not None else 1, 1)
        elif strength is None:
            strength = 1
        if strength > 0:
            ids.append(summary.id)
            notes.append("research pass" + (" (company claim)" if summary.kind == "claim" else ""))
        best = max(best, strength)
    looked = bool(v.prefix("traction.")) or summary is not None
    if not looked:
        return UNKNOWN
    return Metric(best, ids, "; ".join(notes))
