"""Utility label: something usable AND something built, both checked. An editor's label wins."""

from datetime import UTC, datetime

from sqlalchemy import select

from collectors.category import classify
from collectors.evidence import record_evidence
from collectors.models import Evidence, Launchpad, Project
from collectors.seed import ensure_launchpads


def _project(session, slug, evidence, category="other"):
    ensure_launchpads(session)
    lp = session.scalar(select(Launchpad.id).where(Launchpad.slug == "star"))
    p = Project(slug=slug, name=slug, launchpad_id=lp, status="active", category=category,
                website_url=f"https://{slug}.example")  # fmt: skip
    session.add(p)
    session.flush()
    for key, value in evidence.items():
        record_evidence(session, project_id=p.id, kind="check", category="product", key=key,
                        value=value, source_url="https://example.com",
                        fetched_at=datetime.now(UTC), collector="test")  # fmt: skip
    session.commit()
    return p


APP_UP = {"product.site:app": {"up": True}}
REPO = {"code.repo:org/app": {"exists": True, "fork": False}}


def test_needs_both_a_usable_product_and_something_built(session):
    _project(session, "both", {**APP_UP, **REPO})
    _project(session, "app-only", APP_UP)
    _project(session, "code-only", REPO)
    _project(session, "fork", {**APP_UP, "code.repo:org/x": {"exists": True, "fork": True}})
    _project(session, "app-down", {"product.site:app": {"up": False}, **REPO})
    _project(session, "store", {"traction.app_store:apple:1": {"found": True},
                                "code.summary": {"non_fork_repos": 3}})  # fmt: skip
    _project(session, "store-missing", {"traction.app_store:apple:2": {"found": False}, **REPO})
    _project(session, "defillama", {"traction.defillama_tvl:proto": {"tvl_usd": 10}})
    changed = classify(session, editor_slugs=set())
    assert changed == {"both": "utility", "store": "utility", "defillama": "utility"}


def test_editor_label_wins_and_evidence_records_why(session):
    _project(session, "edited", {}, category="utility")
    _project(session, "ruled", {**APP_UP, **REPO})
    classify(session, editor_slugs={"edited"})
    cats = dict(session.execute(select(Project.slug, Project.category)).all())
    assert cats == {"edited": "utility", "ruled": "utility"}
    why = session.scalars(select(Evidence).where(Evidence.key == "product.category")).all()
    assert len(why) == 1  # nothing recorded for the editor's project
    assert why[0].value_json["usable"] == ["product.site:app"]
    assert why[0].value_json["built"] == ["code.repo:org/app"]


def test_a_utility_project_that_loses_its_evidence_goes_back_to_other(session):
    p = _project(session, "was", {**APP_UP, **REPO})
    classify(session, editor_slugs=set())
    record_evidence(session, project_id=p.id, kind="check", category="product",
                    key="product.site:app", value={"up": False}, source_url="https://example.com",
                    fetched_at=datetime.now(UTC), collector="test")  # fmt: skip
    session.commit()
    assert classify(session, editor_slugs=set()) == {"was": "other"}
