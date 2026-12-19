import json

import pytest
from sqlalchemy import func, select

from collectors.backfill import read_research_file, run_backfill
from collectors.models import (
    CoverageScore,
    Evidence,
    Project,
    Raise,
    TokenSnapshot,
    TreasurySnapshot,
)
from collectors.seed import load_seeds
from tests.conftest import SEEDS

EVIDENCE = SEEDS / "evidence_2026-12-02.json"


@pytest.fixture
def seeded(session):
    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    session.commit()
    return session


def count(session, model):
    return session.scalar(select(func.count()).select_from(model))


def test_research_file_validates():
    data = read_research_file(EVIDENCE)
    assert len(data.projects) == 17


def test_backfill_loads_every_project(seeded):
    results = run_backfill(seeded, EVIDENCE)
    seeded.commit()
    assert len(results) == 17
    assert all(v > 0 for v in results.values()), results
    assert count(seeded, CoverageScore) == 17
    assert count(seeded, Raise) == 17
    # every evidence row is sourced and timestamped
    for ev in seeded.scalars(select(Evidence)).all():
        assert ev.source_url.startswith("https://")
        assert ev.fetched_at is not None and ev.last_checked_at is not None


def test_backfill_rerun_creates_no_duplicates(seeded):
    run_backfill(seeded, EVIDENCE)
    seeded.commit()
    before = [
        count(seeded, m) for m in (Evidence, Raise, TokenSnapshot, TreasurySnapshot, CoverageScore)
    ]
    results = run_backfill(seeded, EVIDENCE)
    seeded.commit()
    assert all(v == 0 for v in results.values())
    after = [
        count(seeded, m) for m in (Evidence, Raise, TokenSnapshot, TreasurySnapshot, CoverageScore)
    ]
    assert after == before


def test_runway_is_a_company_reported_claim(seeded):
    run_backfill(seeded, EVIDENCE)
    seeded.commit()
    umbra = seeded.scalar(select(Project).where(Project.slug == "umbra"))
    ev = seeded.scalar(
        select(Evidence).where(
            Evidence.project_id == umbra.id, Evidence.key == "treasury.runway_months"
        )
    )
    assert ev.kind == "claim" and ev.value_json["value"] == 17.6
    snap = seeded.scalar(select(TreasurySnapshot).where(TreasurySnapshot.project_id == umbra.id))
    assert snap.runway_is_company_reported is True


def test_missing_values_stay_missing(seeded):
    run_backfill(seeded, EVIDENCE)
    seeded.commit()
    trace = seeded.scalar(select(Project).where(Project.slug == "trace-trchfhqr"))
    keys = set(seeded.scalars(select(Evidence.key).where(Evidence.project_id == trace.id)).all())
    assert "market.liquidity_usd" not in keys  # unknown, not zero
    assert "treasury.runway_months" not in keys


def test_scores_match_research_file(seeded):
    run_backfill(seeded, EVIDENCE)
    seeded.commit()
    data = json.loads(EVIDENCE.read_text())
    for p in data["projects"]:
        proj = seeded.scalar(select(Project).where(Project.slug == p["slug"]))
        cs = seeded.scalar(select(CoverageScore).where(CoverageScore.project_id == proj.id))
        assert cs.total == p["score"]
        assert cs.scores_json["version"] == "v1-research-pass"


def test_unseeded_project_fails_alone(session, tmp_path):
    """Fault isolation: a project missing from the DB fails without stopping the others."""
    load_seeds(session, SEEDS / "projects.yaml", None)
    session.commit()
    data = json.loads(EVIDENCE.read_text())
    data["projects"][0]["slug"] = "not-seeded"
    path = tmp_path / "e.json"
    path.write_text(json.dumps(data))
    results = run_backfill(session, path)
    session.commit()
    assert results["not-seeded"] == -1
    assert sum(1 for v in results.values() if v > 0) == 16


def test_star_pass_writes_no_placeholder_scores_or_safety_notes(seeded):
    """A later pass without scores or a safety note must not hide the first pass's findings."""
    run_backfill(seeded, EVIDENCE)
    before = count(seeded, CoverageScore)
    run_backfill(seeded, SEEDS / "evidence_2026-12-04_star.json")
    seeded.commit()
    assert count(seeded, CoverageScore) == before
    notes = seeded.scalars(
        select(Evidence).where(
            Evidence.key == "token.authorities_note",
            Evidence.collector.like("%2026-12-04%"),
        )
    ).all()
    assert notes == []
    holders = seeded.scalars(
        select(Evidence).where(
            Evidence.key == "market.holder_count", Evidence.collector.like("%2026-12-04%")
        )
    ).all()
    assert len(holders) == 26
