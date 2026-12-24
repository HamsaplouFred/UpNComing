"""Red and green flags (SPEC Phase 3).

Every rule returns an Outcome: triggered True / False, or None = Unknown (grey). Unknown means
there isn't enough evidence to decide, and the UI must show it as "Unknown", never as passing.
Each outcome cites the evidence ids it rests on. Thresholds are constants at the top so they're
easy to tune.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

from collectors.flags import metrics as m
from collectors.flags.view import View

REPO_YOUNG_DAYS = 90  # oldest repo created less than this many days before launch
LOW_LIQUIDITY_USD = 10_000
HOLDER_CONCENTRATION_PCT = 50  # wallets-only top 10
RUNWAY_SHORT_MONTHS = 9
LONG_RUNWAY_MONTHS = 18
INCIDENT_RECENT_DAYS = 180
DEAD_TOKEN_LIQUIDITY_USD = 1_000
DEAD_TOKENS_MIN = 2
ACTIVE_DEV_DAYS = 30
MULTI_CONTRIBUTOR_MIN = 3
TRACK_RECORD_YEARS = 2
SITE_TEXT_MIN_WORDS = 150  # less than this, the site is likely drawn by script and unread

# Shown on /methodology. Flags are recomputed in full on every run, so no row stores it.
METHODOLOGY_VERSION = "3.1"
METHODOLOGY_DATE = "2026-12-24"


@dataclass(frozen=True)
class Outcome:
    triggered: bool | None
    detail: str
    evidence_ids: list[int] = field(default_factory=list)


def unknown(detail: str, ids: list[int] | None = None) -> Outcome:
    return Outcome(None, detail, ids or [])


@dataclass(frozen=True)
class Rule:
    id: str
    color: str  # "red" | "green" | "info" (a neutral note, never counted as a flag)
    title: str
    check: Callable[[View], Outcome]


def _dt(s: str | None) -> datetime | None:
    return m._dt(s)


def _usd(x: float) -> str:
    return f"${x:,.0f}"


# ---------------------------------------------------------------- red flags


def repo_young(v: View) -> Outcome:
    repos = [r for r in m.live_repos(v) if r.value.get("created_at")]
    if not repos:
        return unknown("No repository creation dates checked yet")
    oldest = min(repos, key=lambda r: r.value["created_at"])
    created = _dt(oldest.value["created_at"])
    ref = (
        datetime(v.launch_date.year, v.launch_date.month, v.launch_date.day, tzinfo=UTC)
        if v.launch_date
        else v.now
    )
    days = (ref - created).days
    when = "the token launch" if v.launch_date else "today"
    name = oldest.value["full_name"]
    detail = f"Oldest repo {name} created {created.date()}, {days} days before {when}"
    if days < 0:
        detail = f"Oldest repo {name} created {created.date()}, after the token launch"
    young = days < REPO_YOUNG_DAYS
    missing = m.unchecked_repos(v)
    if young and missing:  # an older repo may be among the ones we didn't check
        return unknown(
            f"Oldest checked repo {name} created {created.date()}; {missing} other public "
            "repo(s) weren't checked, so the oldest is unknown",
            [r.id for r in repos],
        )
    return Outcome(young, detail, [r.id for r in repos])


def no_commits_since_launch(v: View) -> Outcome:
    items = v.prefix("code.commits_since_launch:")
    if not items:
        return unknown("Commits since launch not checked yet")
    total = sum(i.value.get("count") or 0 for i in items)
    return Outcome(
        total == 0,
        f"{total} commits since launch across {len(items)} repo(s)",
        [i.id for i in items],
    )


def repo_is_fork_or_template(v: View) -> Outcome:
    repos = m.live_repos(v)
    if not repos:
        return unknown("No repositories checked yet")
    readmes = {i.key.split(":", 1)[1]: i for i in v.prefix("code.readme:")}
    derived, ids = [], []
    for r in repos:
        name = r.value["full_name"]
        ids.append(r.id)
        reasons = []
        if r.value.get("fork"):
            reasons.append(f"fork of {r.value.get('parent') or 'another repo'}")
        if r.value.get("template_repository"):
            reasons.append(f"generated from template {r.value['template_repository']}")
        readme = readmes.get(name)
        if readme is not None and readme.value.get("template"):
            reasons.append("template README")
            ids.append(readme.id)
        if reasons:
            derived.append(f"{name}: {', '.join(reasons)}")
    # Only a red flag when there is no original repo at all.
    triggered = len(derived) == len(repos)
    detail = "; ".join(derived) if derived else f"{len(repos)} repo(s), none forked or templated"
    if derived and not triggered:
        detail = f"Some repos are derived ({'; '.join(derived)}), but original repos exist"
    return Outcome(triggered, detail, ids)


def single_contributor(v: View) -> Outcome:
    c = m.max_contributors(v)
    if not c.known:
        return unknown("Contributors not checked yet")
    return Outcome(c.value <= 1, f"Most contributors on any repo: {c.value}", c.ids)


def founder_not_in_repo(v: View) -> Outcome:
    items = v.prefix("team.commits_to_project:")
    if not items:
        return unknown("No team member with a published GitHub account to check")
    verdicts = [i.value.get("in_any") for i in items]
    ids = [i.id for i in items]
    if any(x is True for x in verdicts):
        return Outcome(False, "At least one named team member commits to the project's repos", ids)
    if verdicts and all(x is False for x in verdicts):
        return Outcome(
            True, "None of the named team members appear among the repos' contributors", ids
        )
    return unknown("Contributor lists were incomplete or no repos were checked", ids)


def mint_authority_unlabelled(v: View) -> Outcome:
    a = m.authorities(v)
    if not a.known or a.value["mint"] is None:
        return unknown("Mint authority not checked yet", a.ids)
    if a.value["mint"] == "revoked":
        return Outcome(False, "Mint authority revoked", a.ids)
    label = a.value["mint_label"]
    if label in ("treasury", "multisig"):
        return Outcome(False, f"Mint authority is the project's labelled {label}", a.ids)
    pda = " (a program-controlled address)" if a.value.get("mint_is_pda") else ""
    if m.mint_matched(a, v) is None:
        return unknown(
            f"Mint authority is held by an address{pda}; no published treasury or multisig is "
            "on file to compare it with",
            a.ids,
        )
    return Outcome(
        True,
        f"Mint authority is held by an address not matched to a published treasury "
        f"or multisig{pda}",
        a.ids,
    )


def freeze_authority_active(v: View) -> Outcome:
    a = m.authorities(v)
    if not a.known or a.value["freeze_off"] is None:
        return unknown("Freeze authority not checked yet", a.ids)
    off = a.value["freeze_off"]
    return Outcome(not off, "Freeze authority revoked" if off else "Freeze authority is set", a.ids)


def holder_concentration(v: View) -> Outcome:
    item = v.get("token.top_holders")
    if item is None:
        return unknown("Top holders not checked yet")
    pct = item.value.get("top10_pct_wallets_only")
    raw = item.value.get("top10_pct_raw")
    return Outcome(
        pct > HOLDER_CONCENTRATION_PCT,
        f"Top 10 wallets hold {pct}% (excluding pools, treasuries and other labelled or "
        f"program accounts; {raw}% including them)",
        [item.id],
    )


def low_liquidity(v: View) -> Outcome:
    liq = m.liquidity(v)
    if not liq.known:
        return unknown(
            "No DEX pool, see no_market"
            if liq.note == "no DEX pool"
            else "Liquidity not checked yet",
            liq.ids,
        )
    return Outcome(liq.value < LOW_LIQUIDITY_USD, f"Liquidity {_usd(liq.value)}", liq.ids)


def deployer_dead_tokens(v: View) -> Outcome:
    mints = v.get("token.deployer_mints")
    if mints is None:
        return unknown("Deployer history not checked yet")
    others = mints.value.get("other_mints") or []
    if not others:
        return Outcome(
            False,
            f"No other tokens created in the deployer's first "
            f"{mints.value.get('scanned_tx')} transactions",
            [mints.id],
        )
    shared = [p.slug for p in v.peers if v.deployer and p.deployer == v.deployer]
    if shared:
        # A launchpad's launcher wallet deploys many teams' tokens; its history isn't this team's.
        return unknown(
            f"The deployer also launched {len(shared)} other tracked project(s), so it is a shared "
            "launcher; its other tokens can't be tied to this team",
            [i for i in (mints.id, v.deployer_evidence_id) if i],
        )
    market = v.get("token.deployer_mints_market")
    if market is None:
        return unknown(
            f"Deployer created {len(others)} other token(s); their markets not checked yet",
            [mints.id],
        )
    dead = [
        mint
        for mint, info in (market.value.get("mints") or {}).items()
        if not info.get("pool_found") or (info.get("liquidity_usd") or 0) < DEAD_TOKEN_LIQUIDITY_USD
    ]
    return Outcome(
        len(dead) >= DEAD_TOKENS_MIN,
        f"Deployer created {len(others)} other token(s); {len(dead)} have no pool or under "
        f"{_usd(DEAD_TOKEN_LIQUIDITY_USD)} liquidity",
        [mints.id, market.id],
    )


def site_down(v: View) -> Outcome:
    site = v.get("product.site:website")
    if site is None:
        return unknown("Website not checked")
    if site.value.get("up"):
        return Outcome(False, "Website loads", [site.id])
    reason = site.value.get("error") or f"error {site.value.get('status')}"
    return Outcome(True, f"Website doesn't load ({reason})", [site.id])


def runway_short(v: View) -> Outcome:
    r = m.runway(v)
    if not r.known:
        return unknown("Runway not reported or computed")
    suffix = f" ({r.note})" if r.note else ""
    return Outcome(r.value < RUNWAY_SHORT_MONTHS, f"Runway {r.value} months{suffix}", r.ids)


def below_raise_price(v: View) -> Outcome:
    # Needs the per-token raise price (epic #5); until then it is honestly unknown.
    return unknown("Raise price per token not known yet")


def mcap_below_treasury(v: View) -> Outcome:
    f, t = m.fdv(v), m.treasury_stable_usd(v)
    if not f.known or not t.known:
        return unknown("Valuation or onchain treasury unknown", f.ids + t.ids)
    return Outcome(
        f.value < t.value,
        f"Valuation {_usd(f.value)} vs {_usd(t.value)} in stablecoins held onchain",
        f.ids + t.ids,
    )


def budget_increase(v: View) -> Outcome:
    changes = m.budget_changes(v)
    if not changes:
        return unknown("No budget decisions recorded")
    ids = [c.id for c in changes]
    increases, unclear = [], []
    for c in changes:
        eff = c.value["effect"]
        if eff.get("from_usd") is None or eff.get("to_usd") is None:
            unclear.append(c)
        elif eff["to_usd"] > eff["from_usd"]:
            increases.append(f"{_usd(eff['from_usd'])} to {_usd(eff['to_usd'])}/month")
    if increases:
        return Outcome(True, "Passed budget increase: " + ", ".join(increases), ids)
    if unclear:
        to = unclear[-1].value["effect"].get("to_usd")
        return unknown(
            f"Budget set to {_usd(to)}/month; the previous budget isn't sourced"
            if to
            else "Budget decision recorded without amounts",
            ids,
        )
    return Outcome(False, "Recorded budget decisions did not increase spending", ids)


def incident_recent(v: View) -> Outcome:
    all_inc = m.incidents(v)
    if not all_inc:
        return unknown("No incidents recorded (absence is not proof)")
    recent = m.recent_incidents(v, INCIDENT_RECENT_DAYS)
    ids = [i.id for i in all_inc]
    if recent:
        latest = max(recent, key=lambda i: i.value["date"])
        return Outcome(
            True,
            f"{latest.value['title']} ({latest.value['date']}, {latest.value.get('resolution')})",
            ids,
        )
    return Outcome(False, f"No incident in the last {INCIDENT_RECENT_DAYS} days", ids)


def no_market(v: View) -> Outcome:
    p = m.pool_found(v)
    if not p.known:
        return unknown("Market not checked yet")
    return Outcome(not p.value, "No DEX pool found" if not p.value else "Trades on a DEX", p.ids)


def no_token_use(v: View) -> Outcome:
    dao, stated = v.get("treasury.futarchy_dao"), v.get("token.stated_uses")
    if dao and dao.value.get("found"):
        return Outcome(False, "Holders decide treasury proposals by trading on them", [dao.id])
    if stated and stated.value.get("uses"):
        return Outcome(False, "The site says: " + ", ".join(stated.value["uses"]), [stated.id])
    if stated is None or int(stated.value.get("words") or 0) < SITE_TEXT_MIN_WORDS:
        return unknown("Website text not read (none found, or built in a way we can't read)")
    pages = f"No use for the token found on {stated.value.get('pages_read')} website page(s)"
    if dao is None:  # holders governing a futarchy treasury would be a use; not checked yet
        return unknown(f"{pages}; futarchy treasury not checked", [stated.id])
    return Outcome(True, f"{pages}, and it has no futarchy treasury", [stated.id, dao.id])


def lookalike_ticker(v: View) -> Outcome:
    if not v.ticker:
        return unknown("No ticker")
    same = [p for p in v.peers if p.ticker and p.ticker.upper() == v.ticker.upper()]
    tkr = f"${v.ticker.upper()}"
    if not same:
        return Outcome(False, f"No other tracked token uses {tkr}")
    ids = [x for x in [v.deployer_evidence_id, *(p.deployer_evidence_id for p in same)] if x]
    differ = [p.slug for p in same if v.deployer and p.deployer and p.deployer != v.deployer]
    if differ:
        return Outcome(
            True, f"{tkr} is also used by {', '.join(differ)}, from a different deployer", ids
        )
    names = ", ".join(p.slug for p in same)
    if all(v.deployer and p.deployer == v.deployer for p in same):
        return Outcome(False, f"{tkr} is shared with {names}, same deployer", ids)
    return unknown(f"{tkr} is also used by {names}; deployer unknown", ids)


# -------------------------------------------------------------- green flags


def active_development(v: View) -> Outcome:
    n = m.pushed_last_30d(v)
    if not n.known:
        return unknown("No public code checked")
    return Outcome(
        n.value > 0, f"{n.value} public repo(s) pushed in the last {ACTIVE_DEV_DAYS} days", n.ids
    )


def multi_contributor(v: View) -> Outcome:
    c = m.max_contributors(v)
    if not c.known:
        return unknown("Contributors not checked yet")
    return Outcome(
        c.value >= MULTI_CONTRIBUTOR_MIN, f"Most contributors on any repo: {c.value}", c.ids
    )


def shipped_release(v: View) -> Outcome:
    s = m.shipping(v)
    if not s.known:
        return unknown("No releases or app listings checked")
    return Outcome(
        bool(s.value), "; ".join(s.value) if s.value else "No recent release or app listing", s.ids
    )


def product_live(v: View) -> Outcome:
    site = v.get("product.site:app") or v.get("product.site:website")
    apps = [a for a in v.prefix("traction.app_store:") if a.value.get("found")]
    if apps:
        return Outcome(
            True, f"Listed on the App Store: {apps[0].value.get('name')}", [a.id for a in apps]
        )
    if site is None:
        return unknown("Product site not checked")
    if site.value.get("up") and not site.value.get("placeholder"):
        return Outcome(
            True, f"Site up: {site.value.get('title') or site.value.get('final_url')}", [site.id]
        )
    why = "placeholder page" if site.value.get("placeholder") else "site not reachable"
    return Outcome(False, why.capitalize(), [site.id])


def authorities_safe(v: View) -> Outcome:
    a = m.authorities(v)
    if not a.known or a.value["freeze_off"] is None or a.value["mint"] is None:
        return unknown("Token authorities not fully checked", a.ids)
    if not a.value["freeze_off"]:
        return Outcome(False, "Freeze authority is set", a.ids)
    ok = m.mint_matched(a, v)
    if ok is None:
        return unknown(
            "Freeze authority off; mint authority held by an address with no published treasury "
            "or multisig on file to compare it with",
            a.ids,
        )
    return Outcome(
        ok,
        "Freeze authority off; mint authority revoked or held by the labelled treasury"
        if ok
        else "Freeze authority set, or mint authority held by an unlabelled address",
        a.ids,
    )


def doxxed_with_track_record(v: View) -> Outcome:
    """Shown as "Named founder with a public track record". It never judges whether anyone is
    anonymous: it only reads GitHub accounts the project itself linked."""
    accounts = [a for a in v.prefix("team.github_account:") if a.value.get("exists")]
    if not accounts:
        return unknown("No team member with a published GitHub account")
    commits = {i.key.split(":", 1)[1].lower(): i for i in v.prefix("team.commits_to_project:")}
    ref = v.launch_date or v.now.date()
    ids, hits, pending = [], [], False
    for a in accounts:
        ids.append(a.id)
        created = _dt(a.value.get("created_at"))
        login = a.value.get("login", "")
        c = commits.get(login.lower())
        if c is not None:
            ids.append(c.id)
        old_enough = created is not None and (ref - created.date()) >= timedelta(
            days=365 * TRACK_RECORD_YEARS
        )
        if old_enough and c is not None and c.value.get("in_any"):
            hits.append(f"{login} (GitHub since {created.year}, commits to the project)")
        pending |= old_enough and (c is None or c.value.get("in_any") is None)
    if hits:
        return Outcome(True, "; ".join(hits), ids)
    if pending:
        return unknown(
            f"A linked team account is {TRACK_RECORD_YEARS}+ years old, but its commits to the "
            "project's repos weren't checked",
            ids,
        )
    return Outcome(
        False,
        f"No linked team account is {TRACK_RECORD_YEARS}+ years old and committing to "
        "the project's repos",
        ids,
    )


def independent_traction(v: View) -> Outcome:
    t = m.traction(v)
    if not t.known:
        return unknown("No usage evidence checked")
    return Outcome(t.value >= 2, t.note or "Only company-reported or weak usage signals", t.ids)


def long_runway(v: View) -> Outcome:
    r = m.runway(v)
    if not r.known:
        return unknown("Runway not reported or computed")
    suffix = f" ({r.note})" if r.note else ""
    return Outcome(r.value >= LONG_RUNWAY_MONTHS, f"Runway {r.value} months{suffix}", r.ids)


def follow_on_funding(v: View) -> Outcome:
    rounds = v.prefix("traction.follow_on_funding:")
    if not rounds:
        return unknown("No follow-on round recorded (absence is not proof)")
    parts = []
    for r in rounds:
        amount = f" {_usd(r.value['amount_usd'])}" if r.value.get("amount_usd") else ""
        parts.append(f"{r.value.get('round')}{amount} ({r.value.get('date')})")
    desc = ", ".join(parts)
    return Outcome(True, desc, [r.id for r in rounds])


RED: list[Rule] = [
    Rule("repo_young", "red", "Code repo is young", repo_young),
    Rule("no_commits_since_launch", "red", "No commits since launch", no_commits_since_launch),
    Rule("repo_is_fork_or_template", "red", "Code is a fork or template", repo_is_fork_or_template),
    Rule("single_contributor", "red", "Single contributor", single_contributor),
    Rule("founder_not_in_repo", "red", "Named founders don't commit", founder_not_in_repo),
    Rule(
        "mint_authority_unlabelled",
        "red",
        "Mint authority not matched to a treasury",
        mint_authority_unlabelled,
    ),
    Rule("freeze_authority_active", "red", "Freeze authority active", freeze_authority_active),
    Rule(
        "holder_concentration", "red", "Top wallets hold most of the supply", holder_concentration
    ),
    Rule("low_liquidity", "red", "Low liquidity", low_liquidity),
    Rule("deployer_dead_tokens", "red", "Deployer launched dead tokens", deployer_dead_tokens),
    Rule("site_down", "red", "Website down", site_down),
    Rule("runway_short", "red", "Short runway", runway_short),
    Rule("below_raise_price", "red", "Trades below the raise price", below_raise_price),
    Rule("budget_increase", "red", "Spending increased by vote", budget_increase),
    Rule("incident_recent", "red", "Recent security incident", incident_recent),
    Rule("lookalike_ticker", "red", "Lookalike ticker", lookalike_ticker),
    Rule("no_token_use", "red", "No stated use for the token", no_token_use),
]
GREEN: list[Rule] = [
    Rule("active_development", "green", "Active development", active_development),
    Rule("multi_contributor", "green", "Several contributors", multi_contributor),
    Rule("shipped_release", "green", "Shipped a release", shipped_release),
    Rule("product_live", "green", "Product is live", product_live),
    Rule("authorities_safe", "green", "Token authorities safe", authorities_safe),
    Rule(
        "doxxed_with_track_record",
        "green",
        "Named founder with a public track record",
        doxxed_with_track_record,
    ),
    Rule("independent_traction", "green", "Independent usage evidence", independent_traction),
    Rule("long_runway", "green", "Long runway", long_runway),
    Rule("follow_on_funding", "green", "Follow-on funding", follow_on_funding),
]
INFO: list[Rule] = [
    Rule("no_market", "info", "No market yet", no_market),
    Rule("mcap_below_treasury", "info", "Valued below its treasury", mcap_below_treasury),
]
RULES: list[Rule] = RED + GREEN + INFO


def evaluate(v: View) -> list[tuple[Rule, Outcome]]:
    return [(rule, rule.check(v)) for rule in RULES]
