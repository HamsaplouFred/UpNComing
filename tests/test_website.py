"""Website collector: pages, socials, audits, robots.txt and domain age, offline."""

from sqlalchemy import select

from collectors.models import Evidence, Project
from collectors.run import run
from collectors.seed import load_seeds
from collectors.sources.website import find_socials, interesting_links, token_sentences
from tests.conftest import SEEDS
from tests.fakes import FakeHttp

HOME = """<title>Umbra</title><a href="/team">Team</a><a href="/docs/intro?x=1">Docs</a>
<a href="/private/team">Hidden</a><a href="https://other.com/team">Elsewhere</a>
<a href="https://x.com/UmbraPrivacy">X</a><a href="https://x.com/intent/tweet">share</a>
<a href="https://discord.gg/abc123">Discord</a> mail: hello@umbra.example"""


def test_link_and_social_parsing():
    links = interesting_links("https://umbra.example/", HOME)
    assert links == [
        "https://umbra.example/team",
        "https://umbra.example/docs/intro",
        "https://umbra.example/private/team",
    ]
    socials = find_socials(HOME)
    assert socials["x"] == ["umbraprivacy"] and socials["discord"] == ["abc123"]


def test_collect_obeys_robots_and_records_domain_age(session):
    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    session.commit()
    umbra = session.scalar(select(Project).where(Project.slug == "umbra"))
    umbra.website_url = "https://umbra.example/"
    session.commit()
    http = FakeHttp()
    http.add_get("https://umbra.example/robots.txt", 200, "User-agent: *\nDisallow: /private")
    http.add_get("https://umbra.example/", 200, HOME)
    http.add_get("https://umbra.example/team", 200, "<title>Team</title>Audited by OtterSec")
    http.add_get("https://umbra.example/docs/intro", 200, "<title>Docs</title>")
    http.add_get(
        "https://rdap.org/domain/umbra.example",
        200,
        {"events": [{"eventAction": "registration", "eventDate": "2025-03-01T00:00:00Z"}]},
    )
    http.add_get(
        "https://web.archive.org/cdx/search/cdx?url=umbra.example&limit=1&output=json&fl=timestamp",
        200,
        [["timestamp"], ["20250405000000"]],
    )
    assert run(session, ["website"], ["umbra"], http=http)["website"]["umbra"] == "ok:5"
    assert not [c for c in http.calls if "/private" in c]  # robots.txt obeyed
    ev = {
        e.key: e.value_json
        for e in session.scalars(select(Evidence).where(Evidence.collector == "website"))
    }
    assert [p["title"] for p in ev["product.site_pages"]["pages"]] == ["Umbra", "Team", "Docs"]
    assert ev["product.site_links"]["emails"] == ["hello@umbra.example"]
    assert ev["product.audit_mentions"]["auditors"] == ["ottersec"]
    assert ev["product.domain"]["registered"] == "2025-03-01T00:00:00Z"
    assert ev["product.domain"]["first_archived"] == "2025-04-05"


def test_assets_and_placeholder_emails_ignored():
    page = '<a href="/guide-faq.css">x</a><a href="/team">t</a>'
    assert interesting_links("https://a.example/", page) == ["https://a.example/team"]


def test_domain_age_not_looked_up_again_within_a_month(session):
    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    session.commit()
    umbra = session.scalar(select(Project).where(Project.slug == "umbra"))
    umbra.website_url = "https://umbra.example/"
    session.commit()
    http = FakeHttp()
    http.add_get("https://umbra.example/robots.txt", 404, "")
    http.add_get("https://umbra.example/", 200, "<title>Umbra</title>")
    http.add_get("https://rdap.org/domain/umbra.example", 200, {"events": []})
    http.add_get(
        "https://web.archive.org/cdx/search/cdx?url=umbra.example&limit=1&output=json&fl=timestamp",
        200,
        [["timestamp"]],
    )
    run(session, ["website"], ["umbra"], http=http)
    run(session, ["website"], ["umbra"], http=http)
    assert len([c for c in http.calls if "rdap.org" in c]) == 1


def test_token_sentences_skip_menus_and_split_blocks():
    page = (
        "<nav>Stake Governance Buy the UMB token</nav>"
        "<p>Stake UMB to earn a share of the fees from every swap.</p>"
        "<li>Holders vote on upgrades with the Umbra token.</li>"
        "<p>We build private payments for everyone on Solana.</p>"
    )
    assert token_sentences([page, page], "UMB", "Umbra") == [
        "Holders vote on upgrades with the Umbra token.",
        "Stake UMB to earn a share of the fees from every swap.",
    ]
