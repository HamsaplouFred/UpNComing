"""Promotion: discovered projects go on the site by themselves only when the evidence passes."""

from datetime import UTC, datetime

from sqlalchemy import select

from collectors.evidence import record_evidence
from collectors.models import Launchpad, Project
from collectors.promote import promote
from collectors.seed import ensure_launchpads


def _project(
    session, slug, launchpad, ticker, *, x=None, site=None, pages=1, repo=False,
    status="discovered", url=None,
):  # fmt: skip
    ensure_launchpads(session)
    lp = session.scalar(select(Launchpad.id).where(Launchpad.slug == launchpad))
    p = Project(slug=slug, name=slug, ticker=ticker, launchpad_id=lp, x_handle=x, status=status,
                website_url=url,
                mint_address=f"{slug}Mint")  # fmt: skip
    session.add(p)
    session.flush()

    def ev(key, value):
        record_evidence(session, project_id=p.id, kind="check", category="product", key=key,
                        value=value, source_url="https://example.com", fetched_at=datetime.now(UTC),
                        collector="test")  # fmt: skip

    if site is not None:
        ev("product.site:website", site)
    ev(
        "product.site_pages",
        {"pages": [{"url": f"https://{slug}.example/{i}"} for i in range(pages)]},
    )
    if repo:
        ev("code.repo:org/repo", {"exists": True})
    session.commit()
    return p


UP = {"up": True, "placeholder": False}


def test_launchpad_tokens_need_a_live_site_and_a_unique_ticker(session):
    _project(session, "seal", "star", "SEAL", site=UP)
    _project(session, "dead", "star", "DEAD", site={"up": False})
    _project(session, "soon", "metadao", "SOON", site={"up": True, "placeholder": True})
    _project(session, "nosite", "metadao", "NOSITE")
    _project(session, "trine-a", "star", "TRINE", site=UP)
    _project(session, "trine-b", "star", "TRINE", site=UP)
    assert promote(session) == ["seal"]
    statuses = dict(session.execute(select(Project.slug, Project.status)).all())
    assert statuses["seal"] == "active" and statuses["trine-a"] == "discovered"


def test_x_lead_tokens_also_need_an_x_account_and_real_substance(session):
    _project(session, "rings", "independent", "RINGS", x="ringssol", site=UP, repo=True)
    _project(session, "docs", "independent", "DOCS", x="docs", site=UP, pages=3)
    _project(session, "meme", "independent", "MEME", x="meme", site=UP)  # one-page site, no code
    _project(session, "anon", "independent", "ANON", site=UP, repo=True)  # no X account
    assert promote(session) == ["docs", "rings"]


def test_editor_removals_stay_removed(session):
    _project(session, "gone", "star", "GONE", site=UP, status="removed")
    assert promote(session) == []


def test_someone_elses_site_is_not_a_website(session):
    _project(session, "kho", "star", "KHO", site=UP, url="https://google.com")
    _project(session, "fut", "metadao", "FUT", site=UP, url="https://www.futard.io/launch/abc")
    _project(session, "back", "metadao", "BACK", site=UP, url="https://backable.biz/raises/abc")
    _project(session, "own", "star", "OWN", site=UP, url="https://www.own.example/")
    assert promote(session) == ["own"]
