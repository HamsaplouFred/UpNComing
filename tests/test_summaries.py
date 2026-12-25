"""AI summary pipeline, fully offline: a scripted fake model stands in for Claude."""

import json
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import func, select

from collectors.ai import summarize as sm
from collectors.ai.prompts import BANNED, OUTPUT_SCHEMA, SYSTEM_PROMPT
from collectors.backfill import run_backfill
from collectors.config import Settings
from collectors.evidence import record_evidence
from collectors.flags.view import build_views
from collectors.models import Evidence, Project, Summary
from collectors.run import run
from collectors.seed import load_seeds
from tests.conftest import SEEDS
from tests.fakes import FakeHttp

NOW = datetime(2026, 12, 2, 18, tzinfo=UTC)
RESEARCH_SLUGS = [
    p["slug"] for p in json.loads((SEEDS / "evidence_2026-12-02.json").read_text())["projects"]
]


class FakeLLM:
    """Returns scripted responses in order; a callable script entry gets the pack."""

    model = "fake-model"

    def __init__(self, *script):
        self.script = list(script)
        self.calls: list[list[dict]] = []

    def complete(self, system, messages):
        assert system == SYSTEM_PROMPT
        self.calls.append(messages)
        pack = json.loads(messages[0]["content"].split("\n\n", 1)[1])
        item = self.script.pop(0) if len(self.script) > 1 else self.script[0]
        text = item(pack) if callable(item) else item
        return sm.LLMResult(
            text=text if isinstance(text, str) else json.dumps(text),
            model=self.model,
            stop_reason="end_turn",
        )


def ids_of(pack, kind):
    return [e["id"] for e in pack["evidence"] if e["kind"] == kind]


def good(pack):
    """A brief that follows every rule for whatever pack it gets."""
    checks, claims = ids_of(pack, "check"), ids_of(pack, "claim")
    gap = {"sentences": [], "not_verified": ["No evidence recorded."]}
    body = {
        "overview": [
            {
                "text": "UpNComing found market, token and treasury evidence for this project.",
                "evidence_ids": checks[:2],
            }
        ],
        "brief": {
            "team": gap,
            "shipped": gap,
            "code": gap,
            "token": {
                "sentences": [
                    {
                        "text": "Liquidity and holder figures were checked on DexScreener.",
                        "evidence_ids": checks[:1],
                        "kind": "check",
                    }
                ],
                "not_verified": [],
            },
            "utility": gap,
            "treasury": {
                "sentences": [
                    {
                        "text": "The launchpad page reports the runway.",
                        "evidence_ids": claims[:1],
                        "kind": "claim",
                    }
                ]
                if claims
                else [],
                "not_verified": [] if claims else ["Runway not reported."],
            },
        },
        "unknowns": ["Holder concentration was not checked."],
        "changes_since_last_month": [
            {"text": "A change was recorded.", "evidence_ids": [c["id"]]}
            for c in pack["recent_changes"][:1]
        ],
    }
    return body


def tok(b):
    return b["brief"]["token"]["sentences"][0]


def tre(b):
    return b["brief"]["treasury"]["sentences"][0]


@pytest.fixture
def db(session):
    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    run_backfill(session, SEEDS / "evidence_2026-12-02.json")
    session.commit()
    run(
        session,
        ["traction", "governance", "news"],
        ["loyal", "umbra", "ripcars"],
        http=FakeHttp(),
        settings=Settings(),
    )
    return session


def pack_for(session, slug, now=NOW):
    p = session.scalar(select(Project).where(Project.slug == slug))
    return sm.build_pack(session, p, build_views(session, [p], now)[0], now)


# --- validation ---


def test_valid_summary_passes(db):
    pack = pack_for(db, "umbra")
    body, errors = sm.validate(json.dumps(good(pack)), pack)
    assert errors == [] and body is not None


@pytest.mark.parametrize(
    ("mutate", "expected"),
    [
        (lambda b, p: tok(b).update(evidence_ids=[999999]), "cites ids not in the evidence"),
        (lambda b, p: tok(b).update(evidence_ids=[]), "cites no evidence ids"),
        (lambda b, p: b["overview"].clear(), "overview must have at least one sentence"),
        (
            lambda b, p: tok(b).update(text="Investors should buy before it moons."),
            'banned wording "buy"',
        ),
        (lambda b, p: tok(b).update(text="The token looks undervalued."), "undervalued"),
        (lambda b, p: b["unknowns"].append("Runway will likely grow."), 'banned wording "likely"'),
        (
            lambda b, p: b["brief"]["code"]["not_verified"].append("Probably abandoned."),
            'banned wording "probably"',
        ),
        (
            lambda b, p: tre(b).update(evidence_ids=ids_of(p, "check")[:1]),
            "a claim sentence cites check evidence",
        ),
        (
            lambda b, p: tok(b).update(evidence_ids=ids_of(p, "claim")[:1]),
            "a check sentence cites claim evidence",
        ),
        (
            lambda b, p: b["brief"]["team"].update(not_verified=[]),
            "brief.team: give at least one sentence",
        ),
        (
            lambda b, p: b["brief"]["token"]["sentences"].extend([tok(b)] * 8),
            "brief.token: at most 8 sentences",
        ),
        (
            lambda b, p: b["changes_since_last_month"][0].update(
                evidence_ids=ids_of(p, "check")[:1]
            ),
            "not in recent_changes",
        ),
    ],
)
def test_validation_rejects(db, mutate, expected):
    pack = pack_for(db, "umbra")
    body = good(pack)
    mutate(body, pack)
    out, errors = sm.validate(json.dumps(body), pack)
    assert out is None and any(expected in e for e in errors), errors


def test_validation_rejects_bad_json_and_extra_fields(db):
    pack = pack_for(db, "umbra")
    assert sm.validate("not json", pack)[0] is None
    extra = good(pack) | {"rating": "A+"}
    assert sm.validate(json.dumps(extra), pack)[0] is None


def test_changes_must_be_empty_when_nothing_changed(db):
    pack = pack_for(db, "loyal")
    assert pack["recent_changes"] == []
    body = good(pack)
    body["changes_since_last_month"] = [
        {"text": "Liquidity moved.", "evidence_ids": ids_of(pack, "check")[:1]}
    ]
    assert any("must be empty" in e for e in sm.validate(json.dumps(body), pack)[1])


def test_banned_list_allows_factual_wording():
    fine = [
        "The project buys back tokens below NAV.",
        "A buyback proposal passed.",
        "Investors including DBA joined the round.",
        "The team said it would reimburse users in full.",
    ]
    for text in fine:
        assert not [n for n, pat in BANNED.items() if pat.search(text)], text


def test_schema_is_strict():
    assert OUTPUT_SCHEMA["additionalProperties"] is False
    assert set(OUTPUT_SCHEMA["required"]) == set(OUTPUT_SCHEMA["properties"])


# --- generation with retries (mocked LLM) ---


def test_retries_then_succeeds_and_feeds_back_errors(db):
    pack = pack_for(db, "umbra")
    bad = good(pack)
    tok(bad)["evidence_ids"] = [424242]
    llm = FakeLLM(json.dumps(bad), good)
    body, _result, attempts = sm.generate(llm, pack)
    assert attempts == 2 and body.overview
    retry_msg = llm.calls[1][-1]["content"]
    assert "failed validation" in retry_msg and "424242" in retry_msg


def test_gives_up_after_two_retries(db):
    pack = pack_for(db, "umbra")
    bad = good(pack) | {"overview": []}
    llm = FakeLLM(json.dumps(bad))
    with pytest.raises(sm.SummaryInvalid):
        sm.generate(llm, pack)
    assert len(llm.calls) == 1 + sm.MAX_RETRIES


def test_truncated_output_is_retried(db):
    pack = pack_for(db, "umbra")

    class Cut(FakeLLM):
        def complete(self, system, messages):
            r = super().complete(system, messages)
            if len(self.calls) == 1:
                r.stop_reason, r.text = "max_tokens", '{"overview": ['
            return r

    _, _, attempts = sm.generate(Cut(good), pack)
    assert attempts == 2


# --- end to end: all seed projects, hash-gated regeneration ---


def test_summaries_for_all_research_projects_and_regenerate_only_on_change(db):
    llm = FakeLLM(good)
    first = sm.summarize(db, llm, RESEARCH_SLUGS, now=NOW)
    assert all(s.startswith("created:1") for s in first.values()), first
    assert db.scalar(select(func.count()).select_from(Summary)) == len(RESEARCH_SLUGS)
    stored = db.scalar(select(Summary).limit(1))
    assert (
        stored.body_json["prompt_version"]
        and stored.model == "fake-model"
        and len(stored.evidence_hash) == 64
    )

    # nothing changed: no new calls, no new rows
    calls = len(llm.calls)
    again = sm.summarize(db, llm, RESEARCH_SLUGS, now=NOW + timedelta(hours=1))
    assert set(again.values()) == {"unchanged"} and len(llm.calls) == calls

    # new evidence for one project: only that one regenerates
    umbra = db.scalar(select(Project).where(Project.slug == "umbra"))
    record_evidence(
        db,
        project_id=umbra.id,
        kind="check",
        category="market",
        key="market.liquidity_usd",
        value={"value": 1_000_000.0},  # a small move: no flag changes
        source_url="https://api.dexscreener.com/x",
        fetched_at=NOW + timedelta(hours=2),
        collector="test",
    )
    db.commit()
    # a new value for a fact umbra already had is minor: it waits until the brief is 3 days old
    soon = sm.summarize(db, llm, RESEARCH_SLUGS, now=NOW + timedelta(hours=3))
    assert set(soon.values()) == {"unchanged"} and len(llm.calls) == calls
    third = sm.summarize(db, llm, RESEARCH_SLUGS, now=NOW + sm.REWRITE_AFTER)
    assert third["umbra"].startswith("created") and {
        v for k, v in third.items() if k != "umbra"
    } == {"unchanged"}
    # ...and the change shows up for "what changed since last month"
    pack = pack_for(db, "umbra", NOW + sm.REWRITE_AFTER)
    change = next(c for c in pack["recent_changes"] if c["key"] == "market.liquidity_usd")
    assert change["value"] == {"value": 1_000_000.0} and change["previous_value"] == {
        "value": 1096878.0
    }


def test_a_new_fact_rewrites_the_brief_straight_away(db):
    llm = FakeLLM(good)
    sm.summarize(db, llm, ["umbra"], now=NOW)
    umbra = db.scalar(select(Project).where(Project.slug == "umbra"))
    record_evidence(
        db,
        project_id=umbra.id,
        kind="check",
        category="code",
        key="code.repo:umbra-labs/brand-new",
        value={"stars": 1},
        source_url="https://github.com/umbra-labs/brand-new",
        fetched_at=NOW + timedelta(hours=1),
        collector="test",
    )
    db.commit()
    out = sm.summarize(db, llm, ["umbra"], now=NOW + timedelta(hours=2))
    assert out["umbra"].startswith("created")


def test_rechecking_the_same_value_does_not_change_the_hash(db):
    before = sm.evidence_hash(pack_for(db, "loyal"), "m")
    loyal = db.scalar(select(Project).where(Project.slug == "loyal"))
    row = db.scalar(select(Evidence).where(Evidence.project_id == loyal.id).limit(1))
    record_evidence(
        db,
        project_id=loyal.id,
        kind=row.kind,
        category=row.category,
        key=row.key,
        value=row.value_json,
        source_url=row.source_url,
        fetched_at=NOW + timedelta(days=1),
        collector="test",
    )  # same value -> only last_checked_at moves
    db.commit()
    assert sm.evidence_hash(pack_for(db, "loyal"), "m") == before
    assert sm.evidence_hash(pack_for(db, "loyal"), "other-model") != before


def test_one_failing_project_does_not_stop_the_run(db):
    def picky(pack):
        if pack["project"]["name"] == "Umbra":
            return "nonsense"
        return good(pack)

    out = sm.summarize(db, FakeLLM(picky), ["umbra", "loyal", "ripcars"], now=NOW)
    assert out["umbra"].startswith("error:SummaryInvalid")
    assert out["loyal"].startswith("created") and out["ripcars"].startswith("created")


def test_events_in_window_count_as_changes(db):
    umbra = pack_for(db, "umbra")
    assert [c["key"] for c in umbra["recent_changes"]] == [
        "treasury.proposal:editorial:umbra-v2-monthly-budget"
    ]
    # Rip Cars' round is dated 29 Oct, more than 30 days before 2 Dec: not "since last month"
    assert pack_for(db, "ripcars")["recent_changes"] == []


# --- the real client, with the SDK stubbed (no network) ---


class _Block:
    def __init__(self, text):
        self.type, self.text = "text", text


class _Resp:
    def __init__(self, text, stop="end_turn", model="claude-opus-5-5"):
        self.content, self.stop_reason, self.model = [_Block(text)], stop, model
        self.stop_details = None


class _StubMessages:
    def __init__(self, resp):
        self.resp, self.kwargs = resp, None

    def create(self, **kwargs):
        self.kwargs = kwargs
        return self.resp


class _StubClient:
    def __init__(self, resp):
        self.messages = _StubMessages(resp)
        self.beta = type("B", (), {"messages": _StubMessages(resp)})()


def test_anthropic_client_request_shape():
    client = _StubClient(_Resp('{"ok": 1}'))
    llm = sm.AnthropicLLM(model="claude-opus-5-5", client=client)
    out = llm.complete(SYSTEM_PROMPT, [{"role": "user", "content": "x"}])
    kw = client.beta.messages.kwargs
    assert out.text == '{"ok": 1}' and out.model == "claude-opus-5-5"
    assert kw["fallbacks"] == "default" and kw["betas"] == ["server-side-fallback-2026-07-01"]
    assert kw["system"][0]["cache_control"] == {"type": "ephemeral"}
    assert kw["output_config"]["format"]["type"] == "json_schema"
    assert kw["output_config"]["effort"] == "medium" and "thinking" not in kw
    # a model without server-side fallbacks uses the plain endpoint
    plain = _StubClient(_Resp("{}"))
    sm.AnthropicLLM(model="claude-haiku-5-5", client=plain).complete(SYSTEM_PROMPT, [])
    assert plain.messages.kwargs is not None and "fallbacks" not in plain.messages.kwargs


def test_refusal_is_not_retried():
    llm = sm.AnthropicLLM(model="claude-opus-5-5", client=_StubClient(_Resp("", stop="refusal")))
    with pytest.raises(sm.SummaryRefused):
        llm.complete(SYSTEM_PROMPT, [])


def test_missing_credentials_stop_the_run(db):
    class NoAuth(FakeLLM):
        def complete(self, system, messages):
            raise TypeError('"Could not resolve authentication method. Expected one of api_key"')

    with pytest.raises(TypeError):
        sm.summarize(db, NoAuth(good), ["umbra", "loyal"], now=NOW)
    assert db.scalar(select(func.count()).select_from(Summary)) == 0
