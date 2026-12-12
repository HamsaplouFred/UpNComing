"""SQLAlchemy models for SPEC.md section 4.

Every evidence-bearing row carries `source_url` and `fetched_at`. All datetimes are UTC.
Array columns from the spec (`evidence_ids[]`, `events[]`, `allowed_origins[]`) are JSON so the
same schema runs on SQLite locally and Postgres in production.
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Any, ClassVar

from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def utcnow() -> datetime:
    return datetime.now(UTC)


class Base(DeclarativeBase):
    type_annotation_map: ClassVar = {dict[str, Any]: JSON, list[Any]: JSON}


# Allowed enum-like values, enforced in code (portable across SQLite and Postgres).
PROJECT_CATEGORIES = ("utility", "other")
PROJECT_STATUSES = ("active", "inactive", "liquidated", "removed")
RAISE_STATUSES = ("upcoming", "live", "closed", "failed")
EVIDENCE_KINDS = ("claim", "check")
EVIDENCE_CATEGORIES = (
    "team",
    "code",
    "product",
    "token",
    "market",
    "treasury",
    "traction",
    "incident",
    "press",
    "social",
)
ACCOUNT_LABELS = ("pool", "treasury", "vesting", "multisig", "exchange")
ALERT_TARGETS = ("project", "wallet", "launchpad")

TS = DateTime(timezone=True)


class Launchpad(Base):
    __tablename__ = "launchpads"
    id: Mapped[int] = mapped_column(primary_key=True)
    slug: Mapped[str] = mapped_column(String(64), unique=True)
    name: Mapped[str] = mapped_column(String(128))
    url: Mapped[str] = mapped_column(String(512))
    has_public_api: Mapped[bool] = mapped_column(Boolean, default=False)
    notes: Mapped[str | None] = mapped_column(Text)


class Project(Base):
    __tablename__ = "projects"
    id: Mapped[int] = mapped_column(primary_key=True)
    slug: Mapped[str] = mapped_column(String(128), unique=True)
    name: Mapped[str] = mapped_column(String(256))
    ticker: Mapped[str | None] = mapped_column(String(32), index=True)
    launchpad_id: Mapped[int] = mapped_column(ForeignKey("launchpads.id"))
    launchpad_url: Mapped[str | None] = mapped_column(String(512))
    mint_address: Mapped[str | None] = mapped_column(String(64), index=True)
    website_url: Mapped[str | None] = mapped_column(String(512))
    app_url: Mapped[str | None] = mapped_column(String(512))
    docs_url: Mapped[str | None] = mapped_column(String(512))
    x_handle: Mapped[str | None] = mapped_column(String(64))
    github_owner: Mapped[str | None] = mapped_column(String(128))
    description: Mapped[str | None] = mapped_column(Text)
    category: Mapped[str] = mapped_column(String(16), default="other")
    launch_date: Mapped[date | None] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(16), default="active")
    # Added from seeds/star_test_cases.yaml. Both are launchpad CLAIMS for collectors to check.
    deployer_wallet: Mapped[str | None] = mapped_column(String(64))
    launchpad_verified: Mapped[bool | None] = mapped_column(Boolean)
    # Curator notes: things to check. Never displayed as evidence.
    curator_notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(TS, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(TS, default=utcnow, onupdate=utcnow)

    launchpad: Mapped[Launchpad] = relationship()
    repos: Mapped[list[Repo]] = relationship(back_populates="project")


class Raise(Base):
    __tablename__ = "raises"
    __table_args__ = (UniqueConstraint("project_id", "launchpad_id", "starts_at", "ends_at"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), index=True)
    launchpad_id: Mapped[int] = mapped_column(ForeignKey("launchpads.id"))
    status: Mapped[str] = mapped_column(String(16))
    cap_usd: Mapped[float | None] = mapped_column(Float)
    min_usd: Mapped[float | None] = mapped_column(Float)
    committed_usd: Mapped[float | None] = mapped_column(Float)
    # Amount the project actually accepted. Not in the spec; needed for the `below_raise` flag.
    raised_usd: Mapped[float | None] = mapped_column(Float)
    oversubscription_x: Mapped[float | None] = mapped_column(Float)
    participants: Mapped[int | None] = mapped_column(Integer)
    starts_at: Mapped[datetime | None] = mapped_column(TS)
    ends_at: Mapped[datetime | None] = mapped_column(TS)
    source_url: Mapped[str] = mapped_column(String(1024))
    fetched_at: Mapped[datetime] = mapped_column(TS)


class Repo(Base):
    __tablename__ = "repos"
    __table_args__ = (UniqueConstraint("project_id", "owner", "name"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), index=True)
    owner: Mapped[str] = mapped_column(String(128))
    name: Mapped[str] = mapped_column(String(256))
    url: Mapped[str] = mapped_column(String(512))
    is_primary: Mapped[bool] = mapped_column(Boolean, default=False)

    project: Mapped[Project] = relationship(back_populates="repos")


class Person(Base):
    __tablename__ = "people"
    id: Mapped[int] = mapped_column(primary_key=True)
    display_name: Mapped[str] = mapped_column(String(256))
    # None = not established. We never try to work this out (SPEC rule 2.4).
    is_anonymous: Mapped[bool | None] = mapped_column(Boolean)
    github_username: Mapped[str | None] = mapped_column(String(128), index=True)
    x_handle: Mapped[str | None] = mapped_column(String(64), index=True)
    linkedin_url: Mapped[str | None] = mapped_column(String(512))
    website_url: Mapped[str | None] = mapped_column(String(512))


class ProjectPerson(Base):
    __tablename__ = "project_people"
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), primary_key=True)
    person_id: Mapped[int] = mapped_column(ForeignKey("people.id"), primary_key=True)
    role: Mapped[str] = mapped_column(String(64))
    source_url: Mapped[str] = mapped_column(String(1024))


class Evidence(Base):
    __tablename__ = "evidence"
    __table_args__ = (UniqueConstraint("project_id", "key", "content_hash"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), index=True)
    person_id: Mapped[int | None] = mapped_column(ForeignKey("people.id"))
    repo_id: Mapped[int | None] = mapped_column(ForeignKey("repos.id"))
    kind: Mapped[str] = mapped_column(String(8))
    category: Mapped[str] = mapped_column(String(16), index=True)
    key: Mapped[str] = mapped_column(String(128))
    value_json: Mapped[dict[str, Any]] = mapped_column(JSON)
    source_url: Mapped[str] = mapped_column(String(1024))
    # When this value was first observed.
    fetched_at: Mapped[datetime] = mapped_column(TS)
    # When a collector last saw the same value. Drives "checked X ago" (added beyond the spec).
    last_checked_at: Mapped[datetime] = mapped_column(TS)
    collector: Mapped[str] = mapped_column(String(64))
    content_hash: Mapped[str] = mapped_column(String(64))


class RepoWeeklyActivity(Base):
    __tablename__ = "repo_weekly_activity"
    repo_id: Mapped[int] = mapped_column(ForeignKey("repos.id"), primary_key=True)
    week_start: Mapped[date] = mapped_column(Date, primary_key=True)
    commits: Mapped[int] = mapped_column(Integer)
    unique_authors: Mapped[int | None] = mapped_column(Integer)
    source_url: Mapped[str] = mapped_column(String(1024))
    fetched_at: Mapped[datetime] = mapped_column(TS)


class TokenSnapshot(Base):
    __tablename__ = "token_snapshots"
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), primary_key=True)
    ts: Mapped[datetime] = mapped_column(TS, primary_key=True)
    price_usd: Mapped[float | None] = mapped_column(Float)
    liquidity_usd: Mapped[float | None] = mapped_column(Float)
    volume_24h_usd: Mapped[float | None] = mapped_column(Float)
    fdv_usd: Mapped[float | None] = mapped_column(Float)
    holder_count: Mapped[int | None] = mapped_column(Integer)
    top10_pct_raw: Mapped[float | None] = mapped_column(Float)
    top10_pct_wallets_only: Mapped[float | None] = mapped_column(Float)
    source_url: Mapped[str] = mapped_column(String(1024))


class TreasurySnapshot(Base):
    __tablename__ = "treasury_snapshots"
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), primary_key=True)
    ts: Mapped[datetime] = mapped_column(TS, primary_key=True)
    treasury_usd: Mapped[float | None] = mapped_column(Float)
    monthly_limit_usd: Mapped[float | None] = mapped_column(Float)
    runway_months: Mapped[float | None] = mapped_column(Float)
    runway_is_company_reported: Mapped[bool] = mapped_column(Boolean, default=False)
    source_url: Mapped[str] = mapped_column(String(1024))


class Proposal(Base):
    __tablename__ = "proposals"
    __table_args__ = (UniqueConstraint("project_id", "external_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), index=True)
    external_id: Mapped[str] = mapped_column(String(128))
    title: Mapped[str] = mapped_column(String(512))
    summary: Mapped[str | None] = mapped_column(Text)
    outcome: Mapped[str | None] = mapped_column(String(32))
    decided_at: Mapped[datetime | None] = mapped_column(TS)
    volume_usd: Mapped[float | None] = mapped_column(Float)
    traders: Mapped[int | None] = mapped_column(Integer)
    source_url: Mapped[str] = mapped_column(String(1024))


class KnownAccount(Base):
    __tablename__ = "known_accounts"
    address: Mapped[str] = mapped_column(String(64), primary_key=True)
    label: Mapped[str] = mapped_column(String(16))
    project_id: Mapped[int | None] = mapped_column(ForeignKey("projects.id"))
    source_url: Mapped[str] = mapped_column(String(1024))


class Flag(Base):
    __tablename__ = "flags"
    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), index=True)
    rule_id: Mapped[str] = mapped_column(String(64))
    color: Mapped[str] = mapped_column(String(8))
    # None = unknown (grey): not enough evidence to decide.
    triggered: Mapped[bool | None] = mapped_column(Boolean)
    detail: Mapped[str | None] = mapped_column(Text)
    evidence_ids: Mapped[list[Any]] = mapped_column(JSON, default=list)
    computed_at: Mapped[datetime] = mapped_column(TS, default=utcnow)


class CoverageScore(Base):
    __tablename__ = "coverage_scores"
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), primary_key=True)
    computed_at: Mapped[datetime] = mapped_column(TS, primary_key=True)
    scores_json: Mapped[dict[str, Any]] = mapped_column(JSON)
    total: Mapped[int] = mapped_column(Integer)


class Summary(Base):
    __tablename__ = "summaries"
    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), index=True)
    body_json: Mapped[dict[str, Any]] = mapped_column(JSON)
    model: Mapped[str] = mapped_column(String(128))
    evidence_hash: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(TS, default=utcnow)


class Post(Base):
    """A public social post (X today) that names a project, or that a feed search found.
    project_id is None for feed posts that match no tracked project."""

    __tablename__ = "posts"
    __table_args__ = (UniqueConstraint("source", "external_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    source: Mapped[str] = mapped_column(String(16))
    external_id: Mapped[str] = mapped_column(String(64))
    project_id: Mapped[int | None] = mapped_column(ForeignKey("projects.id"), index=True)
    matched_by: Mapped[str] = mapped_column(String(128))  # "project" or "feed:<query>"
    url: Mapped[str] = mapped_column(String(512))
    text: Mapped[str] = mapped_column(Text)
    posted_at: Mapped[datetime] = mapped_column(TS, index=True)
    author_handle: Mapped[str] = mapped_column(String(64))
    author_name: Mapped[str | None] = mapped_column(String(256))
    author_followers: Mapped[int | None] = mapped_column(Integer)
    author_created_at: Mapped[datetime | None] = mapped_column(TS)
    author_verified: Mapped[bool | None] = mapped_column(Boolean)
    author_automated: Mapped[bool | None] = mapped_column(Boolean)
    likes: Mapped[int | None] = mapped_column(Integer)
    reposts: Mapped[int | None] = mapped_column(Integer)
    replies: Mapped[int | None] = mapped_column(Integer)
    quotes: Mapped[int | None] = mapped_column(Integer)
    views: Mapped[int | None] = mapped_column(Integer)
    sentiment: Mapped[str | None] = mapped_column(String(16))  # positive|negative|neutral|mixed
    sentiment_model: Mapped[str | None] = mapped_column(String(64))
    # AI triage (collectors/ai/triage.py): what the post is about, which projects it names, and
    # whether it carries news an investor would want (a "signal"), with a one-line note
    topic: Mapped[str | None] = mapped_column(String(24))
    mentions: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    signal: Mapped[bool | None] = mapped_column(Boolean)
    note: Mapped[str | None] = mapped_column(String(280))
    # editor's check (collectors/review.py): {"verdict": "right"|"fixed", "was": {...}, "at": iso}
    review: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    fetched_at: Mapped[datetime] = mapped_column(TS, default=utcnow)


class Lead(Base):
    """A project or ticker people keep posting about that we don't track yet (collectors/leads.py).
    Rebuilt every social run from the last LEAD_WINDOW of triaged posts."""

    __tablename__ = "leads"
    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(96), unique=True)
    label: Mapped[str] = mapped_column(String(128))
    names: Mapped[list[str]] = mapped_column(JSON)
    tickers: Mapped[list[str]] = mapped_column(JSON)
    posts: Mapped[int] = mapped_column(Integer)
    accounts: Mapped[int] = mapped_column(Integer)
    signals: Mapped[int] = mapped_column(Integer)
    max_followers: Mapped[int | None] = mapped_column(Integer)
    topics: Mapped[dict[str, int]] = mapped_column(JSON)
    examples: Mapped[list[dict[str, Any]]] = mapped_column(JSON)
    first_seen: Mapped[datetime] = mapped_column(TS)
    last_seen: Mapped[datetime] = mapped_column(TS)
    updated_at: Mapped[datetime] = mapped_column(TS, default=utcnow)


# --- users and B2B (minimal personal data) ---


class JobRun(Base):
    """One run of a scheduled job (collectors/runlog.py), shown on the local review page."""

    __tablename__ = "job_runs"
    id: Mapped[int] = mapped_column(primary_key=True)
    job: Mapped[str] = mapped_column(String(16))  # social | hourly | daily | raises
    started_at: Mapped[datetime] = mapped_column(TS, index=True)
    finished_at: Mapped[datetime] = mapped_column(TS)
    ok: Mapped[bool] = mapped_column(Boolean)
    new_posts: Mapped[int | None] = mapped_column(Integer)  # X posts collected, social only
    problems: Mapped[list[str]] = mapped_column(JSON)  # raw failure messages


class AlertSubscription(Base):
    __tablename__ = "alert_subscriptions"
    id: Mapped[int] = mapped_column(primary_key=True)
    telegram_chat_id: Mapped[str] = mapped_column(String(64), index=True)
    target_type: Mapped[str] = mapped_column(String(16))
    target: Mapped[str] = mapped_column(String(128))
    events: Mapped[list[Any]] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(TS, default=utcnow)


class ApiKey(Base):
    __tablename__ = "api_keys"
    id: Mapped[int] = mapped_column(primary_key=True)
    org_name: Mapped[str] = mapped_column(String(256))
    key_hash: Mapped[str] = mapped_column(String(128), unique=True)
    plan: Mapped[str] = mapped_column(String(32))
    rate_limit: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(TS, default=utcnow)


class EmbedSite(Base):
    __tablename__ = "embed_sites"
    id: Mapped[int] = mapped_column(primary_key=True)
    org_name: Mapped[str] = mapped_column(String(256))
    allowed_origins: Mapped[list[Any]] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(TS, default=utcnow)


class Correction(Base):
    __tablename__ = "corrections"
    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int | None] = mapped_column(ForeignKey("projects.id"))
    requester_contact: Mapped[str] = mapped_column(String(256))
    message: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), default="open")
    created_at: Mapped[datetime] = mapped_column(TS, default=utcnow)


class WatchlistItem(Base):
    """A project a signed-in wallet watches. The site writes these; an account is only a wallet."""

    __tablename__ = "watchlist_items"
    wallet: Mapped[str] = mapped_column(String(64), primary_key=True)
    slug: Mapped[str] = mapped_column(String(128), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(TS, default=utcnow)


class ResearchNote(Base):
    """A signed-in wallet's own notes on one project, included in its due-diligence export."""

    __tablename__ = "research_notes"
    wallet: Mapped[str] = mapped_column(String(64), primary_key=True)
    slug: Mapped[str] = mapped_column(String(128), primary_key=True)
    body: Mapped[str] = mapped_column(Text)
    updated_at: Mapped[datetime] = mapped_column(TS, default=utcnow)


class AskLog(Base):
    """One question asked on a project page, for rate limits and cost caps. `who` is a salted hash
    of the asker's IP, never the IP itself; the question text is not stored."""

    __tablename__ = "ask_log"
    id: Mapped[int] = mapped_column(primary_key=True)
    who: Mapped[str] = mapped_column(String(64), index=True)
    slug: Mapped[str] = mapped_column(String(128))
    ok: Mapped[bool] = mapped_column(Boolean)
    at: Mapped[datetime] = mapped_column(TS, index=True)


class AskPass(Base):
    """One USDC payment for a week of unlimited Ask questions (web/lib/subscription.ts), checked
    on-chain before it is written. Keyed by the transaction signature so it counts once."""

    __tablename__ = "ask_passes"
    signature: Mapped[str] = mapped_column(String(128), primary_key=True)
    wallet: Mapped[str] = mapped_column(String(64), index=True)
    usdc: Mapped[float] = mapped_column(Float)
    at: Mapped[datetime] = mapped_column(TS)


class Swap(Base):
    """A buy of a tracked token through our Jupiter swap, read from our referral fee accounts
    (collectors/fund.py). The people's fund scores and pays out from these rows."""

    __tablename__ = "swaps"
    id: Mapped[int] = mapped_column(primary_key=True)
    signature: Mapped[str] = mapped_column(String(128), unique=True)
    wallet: Mapped[str] = mapped_column(String(64), index=True)
    mint: Mapped[str] = mapped_column(String(64), index=True)
    amount: Mapped[float] = mapped_column(Float)  # tokens bought (UI units)
    fee_mint: Mapped[str] = mapped_column(String(64))
    fee_amount: Mapped[float] = mapped_column(Float)  # our fee, UI units of fee_mint
    fee_usd: Mapped[float | None] = mapped_column(Float)  # None when no price was found
    at: Mapped[datetime] = mapped_column(TS, index=True)


class FundPayout(Base):
    """What one wallet was sent in one people's-fund round, recorded after the owner sends it."""

    __tablename__ = "fund_payouts"
    id: Mapped[int] = mapped_column(primary_key=True)
    round: Mapped[str] = mapped_column(String(32), index=True)
    wallet: Mapped[str] = mapped_column(String(64), index=True)
    value_usd: Mapped[float] = mapped_column(Float)
    tokens: Mapped[dict[str, Any]] = mapped_column(JSON)  # mint -> amount (UI units)
    sent_at: Mapped[datetime] = mapped_column(TS)
