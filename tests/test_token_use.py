from datetime import UTC, datetime

from sqlalchemy import select

from collectors.evidence import record_evidence
from collectors.models import Evidence, Project
from collectors.seed import load_seeds
from collectors.token_use import check_all, stated_uses
from tests.conftest import SEEDS

SENTENCES = ["Stake UMB to earn a share of fees.", "Swap any token privately."]


def test_quotes_must_be_the_sites_own_sentences():
    raw = [
        {"use": "staking", "quote": SENTENCES[0], "note": ""},
        {"use": "staking", "quote": "Stake UMB for 50% APY.", "note": ""},  # not on the site
        {"use": "moon", "quote": SENTENCES[1], "note": ""},  # not a use we know
    ]
    assert stated_uses(raw, SENTENCES) == {
        "uses": ["staking"],
        "quotes": {"staking": [SENTENCES[0]]},
        "notes": {},
    }


def test_asks_again_only_when_the_site_text_changes(session):
    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    umbra = session.scalar(select(Project).where(Project.slug == "umbra"))
    umbra.status = "active"

    def site(sentences):
        record_evidence(
            session, project_id=umbra.id, kind="claim", category="token", key="token.site_text",
            value={"sentences": sentences, "pages_read": 2, "words": 900},
            source_url="https://umbra.example/", fetched_at=datetime.now(UTC),
            collector="website",
        )  # fmt: skip
        session.commit()

    calls = []

    def decide(payload):
        calls.append(payload)
        return [{"use": "staking", "quote": SENTENCES[0], "note": ""}]

    site(SENTENCES)
    assert check_all(session, decide, "m")["umbra"] == "ok:1"
    assert check_all(session, decide, "m")["umbra"] == "unchanged"
    site(SENTENCES[1:])
    assert check_all(session, decide, "m")["umbra"] == "ok:0"  # quote no longer on the site
    assert len(calls) == 2
    ev = session.scalars(select(Evidence).where(Evidence.key == "token.stated_uses")).all()
    assert ev[-1].value_json["uses"] == [] and ev[-1].value_json["words"] == 900
