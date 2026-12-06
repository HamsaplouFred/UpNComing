"""Evidence-coverage scorecard, version 2 (SPEC section 5).

Each category scores 0-2 for how much VERIFIABLE evidence exists, not for how good the project is.
The five bars are shown separately. `total` exists only for sorting, and the UI must say so.
Ties sort by traction, then fewer red flags, then liquidity.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from collectors.flags import metrics as m
from collectors.flags.view import View

VERSION = "v2"
CATEGORIES = ("traction", "build", "runway", "market", "safety")
MARKET_LIQUIDITY_USD = 250_000
MARKET_HOLDERS = 1_000
BUILD_ACTIVE_REPOS = 3
RUNWAY_GOOD, RUNWAY_SOME = 18, 9


@dataclass
class Card:
    scores: dict[str, int | None] = field(default_factory=dict)  # None = unknown, never 0
    reasons: dict[str, str] = field(default_factory=dict)
    evidence_ids: dict[str, list[int]] = field(default_factory=dict)

    def set(self, cat: str, score: int | None, reason: str, ids: list[int] | None = None) -> None:
        self.scores[cat], self.reasons[cat], self.evidence_ids[cat] = (
            score,
            reason,
            sorted(set(ids or [])),
        )

    @property
    def total(self) -> int:
        return sum(s for s in self.scores.values() if s is not None)

    def as_json(self, flag_counts: dict[str, int]) -> dict[str, Any]:
        return {
            "version": VERSION,
            **self.scores,
            "reasons": self.reasons,
            "evidence_ids": self.evidence_ids,
            "flags": flag_counts,
        }


def score_traction(v: View, card: Card) -> None:
    t = m.traction(v)
    if not t.known:
        card.set("traction", None, "No usage evidence checked yet", t.ids)
    elif t.value == 0:
        card.set("traction", 0, "No usage evidence found", t.ids)
    elif t.value >= 2:
        card.set("traction", 2, f"Independent usage or revenue evidence: {t.note}", t.ids)
    else:
        card.set("traction", 1, f"Company-reported or weak usage signals: {t.note}", t.ids)


def score_build(v: View, card: Card) -> None:
    pushed, code, ship = m.pushed_last_30d(v), m.public_code(v), m.shipping(v)
    ids = pushed.ids + code.ids + ship.ids
    if pushed.known and pushed.value >= BUILD_ACTIVE_REPOS:
        card.set(
            "build", 2, f"{pushed.value} public non-fork repos pushed in the last 30 days", ids
        )
    elif ship.known and ship.value:
        card.set("build", 2, f"Verified shipping: {'; '.join(ship.value)}", ids)
    elif code.known and code.value >= 1:
        recent = f", {pushed.value} pushed in the last 30 days" if pushed.known else ""
        card.set("build", 1, f"{code.value} public non-fork repo(s){recent}", ids)
    elif v.prefix("product.app_links:"):
        apps = v.prefix("product.app_links:")
        card.set(
            "build",
            1,
            "App store links on the project's site, not yet verified",
            [a.id for a in apps],
        )
    elif not (pushed.known or code.known or ship.known):
        card.set("build", None, "No public code or shipping checked yet", ids)
    else:
        card.set("build", 0, "No public code or shipping evidence found", ids)


def score_runway(v: View, card: Card) -> None:
    r = m.runway(v)
    note = f" ({r.note})" if r.note else ""
    if not r.known:
        card.set("runway", None, "Runway unknown")
    elif r.value >= RUNWAY_GOOD:
        card.set("runway", 2, f"{r.value} months{note}", r.ids)
    elif r.value >= RUNWAY_SOME:
        card.set("runway", 1, f"{r.value} months{note}", r.ids)
    else:
        card.set("runway", 0, f"{r.value} months{note}", r.ids)


def score_market(v: View, card: Card) -> None:
    liq, h = m.liquidity(v), m.holders(v)
    deep = liq.known and liq.value >= MARKET_LIQUIDITY_USD
    wide = h.known and h.value >= MARKET_HOLDERS
    no_pool = liq.note == "no DEX pool"  # checked and found nothing, which is not unknown
    liq_txt = (
        f"liquidity ${liq.value:,.0f}"
        if liq.known
        else (liq.note if no_pool else "liquidity unknown")
    )
    h_txt = f"{h.value:,.0f} holders" if h.known else "holders unknown"
    if not liq.known and not h.known:
        card.set("market", None, "Market not checked yet")
        return
    card.set("market", int(deep) + int(wide), f"{liq_txt}; {h_txt}", liq.ids + h.ids)


def score_safety(v: View, card: Card) -> None:
    a = m.authorities(v)
    incidents = m.incidents(v)
    ids = a.ids + [i.id for i in incidents]
    unresolved = [i for i in incidents if i.value.get("resolution") == "unresolved"]
    resolved = [i for i in incidents if i.value.get("resolution") in ("reimbursed", "resolved")]
    if unresolved:
        card.set("safety", 0, f"Unresolved incident: {unresolved[-1].value.get('title')}", ids)
        return
    if not a.known or a.value["freeze_off"] is None:
        card.set("safety", None, "Token authorities not checked", ids)
        return
    if not a.value["freeze_off"]:
        card.set("safety", 0, "Freeze authority is active", ids)
        return
    matched = m.mint_matched(a, v)
    if matched and not resolved:
        how = (
            "revoked"
            if a.value["mint"] == "revoked"
            else f"held by the labelled {a.value['mint_label']}"
        )
        card.set(
            "safety", 2, f"Freeze authority off; mint authority {how}; no incident recorded", ids
        )
    elif resolved:
        card.set("safety", 1, f"Incident resolved: {resolved[-1].value.get('title')}", ids)
    elif a.value["mint"] is None:
        card.set("safety", 1, "Freeze authority off; mint authority not checked", ids)
    elif matched is None:
        card.set(
            "safety",
            1,
            "Freeze authority off; mint authority held by an address with no published treasury "
            "or multisig on file to compare it with",
            ids,
        )
    else:
        card.set(
            "safety", 1, "Freeze authority off; mint authority held by an unlabelled address", ids
        )


def score(v: View) -> Card:
    card = Card()
    for fn in (score_traction, score_build, score_runway, score_market, score_safety):
        fn(v, card)
    return card


def sort_key(total: int, traction: int | None, red_flags: int, liquidity: float | None) -> tuple:
    """Higher total first; ties: more traction, then fewer red flags, then more liquidity."""
    return (-total, -(traction or 0), red_flags, -(liquidity or 0))
