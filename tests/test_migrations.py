from sqlalchemy import inspect

from collectors.models import Base


def test_fresh_db_has_every_table(engine):
    tables = set(inspect(engine).get_table_names())
    assert set(Base.metadata.tables) <= tables
    assert len(Base.metadata.tables) == 28


def test_evidence_columns(engine):
    cols = {c["name"] for c in inspect(engine).get_columns("evidence")}
    assert {"source_url", "fetched_at", "last_checked_at", "kind", "content_hash"} <= cols


def test_evidence_unique_constraint(engine):
    uniques = inspect(engine).get_unique_constraints("evidence")
    assert any(set(u["column_names"]) == {"project_id", "key", "content_hash"} for u in uniques)
