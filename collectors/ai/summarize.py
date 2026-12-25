"""AI evidence summaries (SPEC Phase 4).

Flow per project:
  1. build_pack(): the project's latest evidence, flags, coverage bars and the last 30 days of
     changes, as one JSON document. Timestamps that move on every re-check are left out, so the
     pack only changes when the evidence does.
  2. evidence_hash(): sha256 of the pack + prompt version + model. If the newest stored summary has
     the same hash, nothing is regenerated.
  3. generate(): ask the model for strict JSON (structured outputs), then validate it in code
     (schema, real evidence ids, a citation on every sentence, claims vs checks, recent-only
     changes, banned wording). On failure, send the errors back and retry, up to 2 retries.
  4. Store the validated body in `summaries`.

The model client sits behind the small `LLM` protocol, so tests run offline with a fake.
"""

from __future__ import annotations

import hashlib
import json
import logging
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Literal, Protocol

from pydantic import BaseModel, ConfigDict, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from collectors.ai.prompts import BANNED, OUTPUT_SCHEMA, PROMPT_VERSION, QUESTIONS, SYSTEM_PROMPT
from collectors.flags.rules import evaluate
from collectors.flags.view import View, build_views
from collectors.models import Evidence, Launchpad, Project, Summary
from collectors.scoring.coverage import score

logger = logging.getLogger("collectors.ai")

MAX_RETRIES = 2
CHANGES_WINDOW_DAYS = 30
# Keys that are events: newly recorded counts as a change, not just a changed value.
EVENT_PREFIXES = ("treasury.proposal:", "incident:", "traction.follow_on_funding:")
_LIST_LIMITS = {"top": 5, "repos": 5, "other_mints": 5}  # trim long lists inside values


# ------------------------------------------------------------------ pack + hash


def _compact(value: Any) -> Any:
    if isinstance(value, dict):
        out = {}
        for k, v in value.items():
            if isinstance(v, list) and k in _LIST_LIMITS and len(v) > _LIST_LIMITS[k]:
                out[k] = [_compact(x) for x in v[: _LIST_LIMITS[k]]]
                out[f"{k}_total"] = len(v)
            else:
                out[k] = _compact(v)
        return out
    if isinstance(value, list):
        return [_compact(x) for x in value]
    return value


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def recent_changes(session: Session, project_id: int, now: datetime) -> list[dict[str, Any]]:
    """What changed in the last 30 days, one entry per key:
    - a value that differs from what it was at the start of the window (or, for a key first seen
      inside the window, from its first value): latest vs previous;
    - events (proposals, incidents, funding rounds) recorded in the window. A dated event counts
      only if its own date is inside the window."""
    rows = session.scalars(
        select(Evidence)
        .where(Evidence.project_id == project_id)
        .order_by(Evidence.fetched_at, Evidence.id)
    ).all()
    cutoff = now - timedelta(days=CHANGES_WINDOW_DAYS)
    by_key: dict[str, list[Evidence]] = {}
    for row in rows:
        by_key.setdefault(row.key, []).append(row)
    out = []
    for key, history in sorted(by_key.items()):
        latest = history[-1]
        if _aware(latest.fetched_at) < cutoff:
            continue  # nothing new in the window
        if key.startswith(EVENT_PREFIXES):
            dated = latest.value_json.get("date") or latest.value_json.get("decided_at")
            if dated is None or dated >= cutoff.date().isoformat():
                out.append(
                    {
                        "id": latest.id,
                        "key": key,
                        "kind": latest.kind,
                        "value": _compact(latest.value_json),
                        "date": dated,
                        "basis": "dated in the window" if dated else "newly recorded",
                        "source_url": latest.source_url,
                    }
                )
            continue
        before = [r for r in history if _aware(r.fetched_at) < cutoff]
        baseline = before[-1] if before else (history[0] if len(history) > 1 else None)
        if baseline is None or baseline.content_hash == latest.content_hash:
            continue
        out.append(
            {
                "id": latest.id,
                "key": key,
                "kind": latest.kind,
                "value": _compact(latest.value_json),
                "previous_value": _compact(baseline.value_json),
                "previous_id": baseline.id,
                "first_seen": _aware(latest.fetched_at).date().isoformat(),
                "source_url": latest.source_url,
            }
        )
    return out


def build_pack(session: Session, project: Project, view: View, now: datetime) -> dict[str, Any]:
    launchpad = session.get(Launchpad, project.launchpad_id)
    # first-seen date: stable across re-checks, unlike last_checked_at, so it doesn't move the hash
    first_seen = {
        r.id: _aware(r.fetched_at).date().isoformat()
        for r in session.scalars(select(Evidence).where(Evidence.project_id == project.id)).all()
    }
    evidence = [
        {
            "id": i.id,
            "kind": i.kind,
            "category": i.category,
            "key": i.key,
            "value": _compact(i.value),
            "source_url": i.source_url,
            "first_seen": first_seen.get(i.id),
        }
        for i in sorted(view.items.values(), key=lambda i: i.id)
    ]
    flags = [
        {
            "rule": rule.id,
            "title": rule.title,
            "color": rule.color,
            "status": {True: "triggered", False: "not triggered", None: "unknown"}[o.triggered],
            "detail": o.detail,
            "evidence_ids": sorted(set(o.evidence_ids)),
        }
        for rule, o in evaluate(view)
    ]
    card = score(view)
    return {
        "project": {
            "name": project.name,
            "ticker": project.ticker,
            "launchpad": launchpad.name if launchpad else None,
            "category": project.category,
            "launch_date": project.launch_date.isoformat() if project.launch_date else None,
        },
        "evidence": evidence,
        "flags": flags,
        "coverage": {
            cat: {
                "score": card.scores[cat],
                "reason": card.reasons[cat],
                "evidence_ids": card.evidence_ids[cat],
            }
            for cat in card.scores
        },
        "recent_changes": recent_changes(session, project.id, now),
    }


def evidence_hash(pack: dict[str, Any], model: str) -> str:
    blob = json.dumps(
        {"pack": pack, "prompt": PROMPT_VERSION, "model": model},
        sort_keys=True,
        separators=(",", ":"),
        default=str,
    )
    return hashlib.sha256(blob.encode()).hexdigest()


REWRITE_AFTER = timedelta(days=3)  # minor changes (prices, post counts) wait this long


def major_hash(pack: dict[str, Any]) -> str:
    """What counts as news: project details, which flags fire, and which facts exist (a new raise,
    repo or team member adds a key; a price or follower count only changes a value)."""
    blob = json.dumps(
        {
            "project": pack["project"],
            "flags": sorted((f["rule"], f["status"]) for f in pack["flags"]),
            "facts": sorted({e["key"] for e in pack["evidence"]}),
            "prompt": PROMPT_VERSION,
        },
        sort_keys=True,
        default=str,
    )
    return hashlib.sha256(blob.encode()).hexdigest()


def due(latest: Summary | None, h: str, major: str, now: datetime) -> bool:
    """Rewrite when the evidence changed and either the change is major or the brief is old."""
    if latest is None:
        return True
    if latest.evidence_hash == h:
        return False
    # briefs written before major_hash existed count as matching, so they wait for the age rule
    if latest.body_json.get("major_hash", major) != major:
        return True
    return now - _aware(latest.created_at) >= REWRITE_AFTER


# ------------------------------------------------------------------ validation


class Sentence(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str
    evidence_ids: list[int]


class BriefSentence(Sentence):
    kind: Literal["check", "claim"]


class Answer(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sentences: list[BriefSentence]
    not_verified: list[str]


class Brief(BaseModel):
    model_config = ConfigDict(extra="forbid")
    team: Answer
    shipped: Answer
    code: Answer
    token: Answer
    utility: Answer
    treasury: Answer


class SummaryBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    overview: list[Sentence]
    brief: Brief
    unknowns: list[str]
    changes_since_last_month: list[Sentence]


MAX_PER_QUESTION = 8


def _all_sentences(body: SummaryBody) -> list[tuple[str, Sentence]]:
    out: list[tuple[str, Sentence]] = [
        (f"overview[{n}]", s) for n, s in enumerate(body.overview, 1)
    ]
    for q in QUESTIONS:
        out += [(f"brief.{q}[{n}]", s) for n, s in enumerate(getattr(body.brief, q).sentences, 1)]
    out += [
        (f"changes_since_last_month[{n}]", s)
        for n, s in enumerate(body.changes_since_last_month, 1)
    ]
    return out


def validate(raw: str, pack: dict[str, Any]) -> tuple[SummaryBody | None, list[str]]:
    """Returns (body, errors). body is None when there are any errors."""
    try:
        body = SummaryBody.model_validate_json(raw)
    except ValidationError as exc:
        return None, [f"Output does not match the schema: {exc.errors()[:3]}"]

    kinds = {e["id"]: e["kind"] for e in pack["evidence"]}
    recent_ids = {c["id"] for c in pack["recent_changes"]} | {
        c["previous_id"] for c in pack["recent_changes"] if c.get("previous_id")
    }
    known = set(kinds) | recent_ids
    errors: list[str] = []
    if not body.overview:
        errors.append("overview must have at least one sentence")
    if not pack["recent_changes"] and body.changes_since_last_month:
        errors.append("changes_since_last_month must be empty: recent_changes is empty")
    for q in QUESTIONS:
        answer = getattr(body.brief, q)
        if not answer.sentences and not answer.not_verified:
            errors.append(f"brief.{q}: give at least one sentence or one not_verified phrase")
        if len(answer.sentences) > MAX_PER_QUESTION:
            errors.append(f"brief.{q}: at most {MAX_PER_QUESTION} sentences")

    for where, s in _all_sentences(body):
        if not s.text.strip():
            errors.append(f"{where}: empty sentence")
        if not s.evidence_ids:
            errors.append(f"{where}: cites no evidence ids")
        bad = [i for i in s.evidence_ids if i not in known]
        if bad:
            errors.append(f"{where}: cites ids not in the evidence: {bad}")
        if isinstance(s, BriefSentence):
            other = "check" if s.kind == "claim" else "claim"
            if any(kinds.get(i) == other for i in s.evidence_ids):
                errors.append(f"{where}: a {s.kind} sentence cites {other} evidence")
        if where.startswith("changes_since_last_month") and any(
            i not in recent_ids for i in s.evidence_ids
        ):
            errors.append(f"{where}: cites evidence that is not in recent_changes")

    texts = [(where, s.text) for where, s in _all_sentences(body)]
    texts += [(f"unknowns[{n}]", u) for n, u in enumerate(body.unknowns, 1)]
    for q in QUESTIONS:
        texts += [
            (f"brief.{q}.not_verified[{n}]", u)
            for n, u in enumerate(getattr(body.brief, q).not_verified, 1)
        ]
    for where, text in texts:
        for name, pattern in BANNED.items():
            if pattern.search(text):
                errors.append(f'{where}: banned wording "{name}" in: {text!r}')
    return (None, errors) if errors else (body, [])


# ------------------------------------------------------------------ model client


@dataclass
class LLMResult:
    text: str
    model: str
    stop_reason: str | None = None


class LLM(Protocol):
    model: str

    def complete(self, system: str, messages: list[dict[str, Any]]) -> LLMResult: ...


class SummaryRefused(Exception):
    pass


class SummaryInvalid(Exception):
    def __init__(self, errors: list[str]):
        super().__init__("; ".join(errors[:5]))
        self.errors = errors


# Models that accept the server-side `fallbacks` parameter (re-run a refused request on another
# model inside the same call).
FALLBACK_MODELS = {
    "claude-opus-5-5",
    "claude-opus-5",
    "claude-fable-5-2",
    "claude-fable-5-1",
    "claude-sonnet-5-5",
}
DEFAULT_MODEL = "claude-opus-5-5"


class AnthropicLLM:
    """Claude via the official SDK. Strict JSON via structured outputs, the frozen system prompt
    is prompt-cached, and refusals fall back to another model server-side where supported."""

    def __init__(
        self,
        model: str | None = None,
        effort: str = "medium",
        client: Any = None,
        api_key: str | None = None,
    ):
        import anthropic

        self.model = model or DEFAULT_MODEL
        self.effort = effort
        # The SDK reads credentials from the process environment (or an `ant auth login` profile);
        # a key that only lives in .env is passed explicitly.
        self.client = client or (
            anthropic.Anthropic(api_key=api_key) if api_key else anthropic.Anthropic()
        )

    def complete(self, system: str, messages: list[dict[str, Any]]) -> LLMResult:
        kwargs: dict[str, Any] = {
            "model": self.model,
            # A full brief plus thinking overran 16k; above ~21.3k the SDK requires streaming.
            "max_tokens": 21000,
            "system": [{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
            "output_config": {
                "effort": self.effort,
                "format": {"type": "json_schema", "schema": OUTPUT_SCHEMA},
            },
            "messages": messages,
        }
        if self.model in FALLBACK_MODELS:
            resp = self.client.beta.messages.create(
                betas=["server-side-fallback-2026-07-01"], fallbacks="default", **kwargs
            )
        else:
            resp = self.client.messages.create(**kwargs)
        if resp.stop_reason == "refusal":
            raise SummaryRefused(str(getattr(resp, "stop_details", None)))
        text = next((b.text for b in resp.content if b.type == "text"), "")
        return LLMResult(text=text, model=resp.model, stop_reason=resp.stop_reason)


def is_fatal(exc: Exception) -> bool:
    """Missing or rejected credentials fail every project identically: stop the run instead."""
    try:
        import anthropic

        if isinstance(exc, anthropic.AuthenticationError | anthropic.PermissionDeniedError):
            return True
    except ImportError:  # pragma: no cover
        pass
    return isinstance(exc, TypeError) and "authentication" in str(exc).lower()


# ------------------------------------------------------------------ generate + store


def user_message(pack: dict[str, Any]) -> str:
    return "Write the research brief for this project.\n\n" + json.dumps(
        pack, indent=1, default=str
    )


def generate(llm: LLM, pack: dict[str, Any]) -> tuple[SummaryBody, LLMResult, int]:
    """Returns (body, last result, attempts). Raises SummaryInvalid after MAX_RETRIES retries."""
    messages: list[dict[str, Any]] = [{"role": "user", "content": user_message(pack)}]
    errors: list[str] = []
    for attempt in range(1, MAX_RETRIES + 2):
        result = llm.complete(SYSTEM_PROMPT, messages)
        if result.stop_reason == "max_tokens":
            errors = ["The output was cut off (max_tokens). Write a shorter summary."]
        else:
            body, errors = validate(result.text, pack)
            if body is not None:
                return body, result, attempt
        messages += [
            {"role": "assistant", "content": result.text or "(empty)"},
            {
                "role": "user",
                "content": "That summary failed validation:\n- "
                + "\n- ".join(errors[:20])
                + "\nReturn the full corrected JSON. Follow every rule in the instructions.",
            },
        ]
    raise SummaryInvalid(errors)


def summarize(
    session: Session,
    llm: LLM,
    slugs: Sequence[str] | None = None,
    *,
    force: bool = False,
    now: datetime | None = None,
) -> dict[str, str]:
    """Summarise projects. Returns {slug: "created:<attempts>" | "unchanged" | "error:<msg>"}."""
    now = now or datetime.now(UTC)
    q = select(Project).where(Project.status == "active").order_by(Project.slug)
    if slugs:
        q = q.where(Project.slug.in_(slugs))
    projects = session.scalars(q).all()
    views = {v.slug: v for v in build_views(session, list(projects), now)}
    out: dict[str, str] = {}
    for project in projects:
        try:
            pack = build_pack(session, project, views[project.slug], now)
            h, major = evidence_hash(pack, llm.model), major_hash(pack)
            latest = session.scalar(
                select(Summary)
                .where(Summary.project_id == project.id)
                .order_by(Summary.created_at.desc(), Summary.id.desc())
                .limit(1)
            )
            if not force and not due(latest, h, major, now):
                out[project.slug] = "unchanged"
            else:
                body, result, attempts = generate(llm, pack)
                session.add(
                    Summary(
                        project_id=project.id,
                        body_json={
                            **body.model_dump(),
                            "prompt_version": PROMPT_VERSION,
                            "generated_at": now.isoformat(),
                            "attempts": attempts,
                            "major_hash": major,
                        },
                        model=result.model,
                        evidence_hash=h,
                        created_at=now,
                    )
                )
                session.commit()
                out[project.slug] = f"created:{attempts}"
        except Exception as exc:  # one project's failure never stops the run...
            session.rollback()
            if is_fatal(exc):  # ...unless it would fail every project the same way
                raise
            out[project.slug] = f"error:{type(exc).__name__}: {exc}"[:300]
        level = logging.ERROR if out[project.slug].startswith("error") else logging.INFO
        logger.log(
            level,
            "summary",
            extra={"fields": {"project": project.slug, "status": out[project.slug]}},
        )
    return out
