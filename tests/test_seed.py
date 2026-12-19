from datetime import date

import pytest
from pydantic import ValidationError
from sqlalchemy import func, select

from collectors.models import Launchpad, Person, Project, ProjectPerson, Repo
from collectors.seed import SeedProject, load_seeds, merge_seeds, read_seed_file
from tests.conftest import SEEDS

PROJECTS = SEEDS / "projects.yaml"
STAR = SEEDS / "star_test_cases.yaml"


def count(session, model):
    return session.scalar(select(func.count()).select_from(model))


def test_seed_files_validate():
    assert len(read_seed_file(PROJECTS)) == 46
    assert len(read_seed_file(STAR)) == 26


def test_seed_loads_cleanly(session):
    n = load_seeds(session, PROJECTS, STAR)
    session.commit()
    # 46 + 26 with 4 slugs in both files
    assert n == 68
    assert count(session, Project) == 68
    assert count(session, Launchpad) == 3  # metadao, star, independent
    star = session.scalar(select(Launchpad).where(Launchpad.slug == "star"))
    star_projects = session.scalars(select(Project).where(Project.launchpad_id == star.id)).all()
    assert len(star_projects) == 29
    assert all(p.status == "active" for p in star_projects)
    faf = session.scalar(select(Project).where(Project.slug == "faf-fafxvxnk"))
    assert faf is not None and faf.status == "removed"


def test_seed_is_idempotent(session):
    load_seeds(session, PROJECTS, STAR)
    session.commit()
    before = [count(session, m) for m in (Project, Person, ProjectPerson, Repo)]
    load_seeds(session, PROJECTS, STAR)
    session.commit()
    assert [count(session, m) for m in (Project, Person, ProjectPerson, Repo)] == before


def test_overlap_merge_rules(session):
    load_seeds(session, PROJECTS, STAR)
    session.commit()
    compute = session.scalar(select(Project).where(Project.slug == "compute-4wtwlfkm"))
    # projects.yaml wins on fields it sets (https site), star file fills gaps (deployer wallet)
    assert compute.website_url.startswith("https://decentralizedcompute.company")
    assert compute.deployer_wallet == "AmP7LzuR7nx7gkmi3Po9WQkomByLoQNzb6ojeTYQbxcB"
    assert compute.launchpad_verified is True
    assert compute.launch_date == date(2026, 7, 22)
    repos = session.scalars(select(Repo).where(Repo.project_id == compute.id)).all()
    assert [(r.owner, r.name, r.is_primary) for r in repos] == [
        ("anilyagiz", "tdcc-exact-core", True)
    ]
    star = session.scalar(select(Project).where(Project.slug == "star-stargwr5"))
    team = session.scalars(
        select(Person.display_name)
        .join(ProjectPerson, ProjectPerson.person_id == Person.id)
        .where(ProjectPerson.project_id == star.id)
    ).all()
    assert sorted(team) == ["Adam Bergeman", "Darryn"]  # no duplicates from the second file


def test_people_never_merged_on_name_alone(session):
    load_seeds(session, PROJECTS, STAR)
    session.commit()
    links = session.scalars(select(ProjectPerson)).all()
    assert all(link.source_url.startswith("http") for link in links)
    # every person without a handle is linked to exactly one project
    for person in session.scalars(select(Person)).all():
        if not (person.x_handle or person.github_username):
            n = session.scalar(
                select(func.count())
                .select_from(ProjectPerson)
                .where(ProjectPerson.person_id == person.id)
            )
            assert n == 1
        # set only where the seed says so: a filing says it, or only a handle was ever published
        filed = {
            m.display_name
            for sp in read_seed_file(PROJECTS) + read_seed_file(STAR)
            for m in sp.team
            if m.is_anonymous
        }
        assert person.is_anonymous is (True if person.display_name in filed else None)


def test_rejects_bad_rows():
    with pytest.raises(ValidationError):
        SeedProject.model_validate({"slug": "Bad Slug", "name": "x", "launchpad": "star"})
    with pytest.raises(ValidationError):
        SeedProject.model_validate({"slug": "x", "name": "x", "launchpad": "pumpfun"})
    with pytest.raises(ValidationError):
        SeedProject.model_validate({"slug": "x", "name": "x", "launchpad": "star", "surprise": 1})


def test_merge_primary_wins():
    a = SeedProject(slug="x", name="A", launchpad="star", website_url="https://a.example")
    b = SeedProject(
        slug="x",
        name="B",
        launchpad="star",
        website_url="https://b.example",
        deployer_wallet="W" * 32,
    )
    (m,) = merge_seeds([a], [b])
    assert m.name == "A" and str(m.website_url).startswith("https://a.example")
    assert m.deployer_wallet == "W" * 32


def test_filed_prior_experience_is_a_sourced_claim(session):
    from collectors.models import Evidence

    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")  # idempotent
    hunter = session.scalar(select(Person).where(Person.display_name == "Krutarth Shah"))
    rows = session.scalars(
        select(Evidence).where(
            Evidence.person_id == hunter.id, Evidence.key.like("team.prior_experience:%")
        )
    ).all()
    assert len(rows) == 1
    ev = rows[0]
    assert (ev.kind, ev.category) == ("claim", "team")
    assert "Superteam India" in ev.value_json["text"]
    assert ev.source_url == "https://app.blockworks.com/projects/umbra/disclosures"
    # the project said so: P2P files its team under pseudonyms
    gitchad = session.scalar(select(Person).where(Person.display_name == "Gitchad"))
    assert gitchad.is_anonymous is True
    assert hunter.is_anonymous is None


def test_founder_checks_become_sourced_checks_and_reject_strangers(session, tmp_path):
    from collectors.models import Evidence

    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    rows = session.scalars(select(Evidence).where(Evidence.key.like("team.claim_check:%"))).all()
    assert rows and all(r.kind == "check" and r.collector == "editor" for r in rows)
    kiwi = next(r for r in rows if "Kiwimoney" in r.value_json["claim"])
    assert kiwi.value_json["verdict"] == "confirmed" and kiwi.source_url.startswith("https://inc42")

    bad = tmp_path / "editorial.yaml"
    bad.write_text(
        "founder_checks:\n  - {project: credible, person: Nobody, claim: x, verdict: confirmed,"
        " note: x, source_url: https://x.org, checked_on: 2026-12-04}\n"
    )
    with pytest.raises(ValueError, match="not on"):
        load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml", bad)


def test_independent_solana_project_seeds(session, tmp_path):
    # Scope since 2026-12-05: Solana tokens launched outside MetaDAO and Star belong on the site.
    f = tmp_path / "projects.yaml"
    f.write_text("- {slug: solo, name: Solo, launchpad: independent, notes: launched on its own}\n")
    (tmp_path / "editorial.yaml").write_text("{}\n")
    assert load_seeds(session, f, None, tmp_path / "editorial.yaml") == 1
    project = session.scalar(select(Project).where(Project.slug == "solo"))
    assert session.get(Launchpad, project.launchpad_id).slug == "independent"
