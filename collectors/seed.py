"""Load the curated seed files into the database.

`seeds/projects.yaml` (checked projects) and `seeds/star_test_cases.yaml` (Star red-flag fixtures)
overlap on a few slugs. When both define a project, projects.yaml wins on every field it sets, and
star_test_cases.yaml fills in only the fields projects.yaml leaves empty (deployer_wallet,
launchpad_verified, docs_url). Repos and team are merged. Re-running is idempotent.
"""

from __future__ import annotations

import hashlib
import logging
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, HttpUrl, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from collectors.editorial import Editorial, read_editorial
from collectors.evidence import record_evidence
from collectors.logs import log
from collectors.models import KnownAccount, Launchpad, Person, Project, ProjectPerson, Repo

logger = logging.getLogger(__name__)

# Both seed files were collected on this date (see their headers).
SEED_COLLECTED_AT = datetime(2026, 12, 2, tzinfo=UTC)

LAUNCHPADS = {
    "metadao": {
        "name": "MetaDAO",
        "url": "https://metadao.fi",
        "has_public_api": False,
        "notes": "Terms of Service ban automated access to metadao.fi. See README Decisions.",
    },
    "star": {
        "name": "Star",
        "url": "https://star.fun",
        "has_public_api": False,
        "notes": "Terms 21.1(i) forbid bots; robots.txt disallows /api/. See README Decisions.",
    },
    # Solana tokens launched outside MetaDAO and Star (another launchpad or none); seeded by hand.
    "independent": {
        "name": "Independent",
        "url": "",  # no launchpad page; the site hides the launchpad link when this is empty
        "has_public_api": False,
        "notes": "Launched outside MetaDAO and Star. Where it launched is in the project's notes.",
    },
}


class SeedTeamMember(BaseModel):
    model_config = ConfigDict(extra="forbid")
    display_name: str
    role: str
    source_url: HttpUrl
    x_handle: str | None = None
    github_username: str | None = None
    linkedin_url: HttpUrl | None = None
    # What the project filed about this person (e.g. a Blockworks disclosure): a claim, not checked.
    prior_experience: str | None = None
    # True only when the project itself says the person works under a pseudonym.
    is_anonymous: bool | None = None


class SeedRepo(BaseModel):
    model_config = ConfigDict(extra="forbid")
    owner: str
    name: str
    is_primary: bool = False


class SeedProject(BaseModel):
    # `rank` and `evidence_score` describe the research pass, not the project; backfill owns them.
    model_config = ConfigDict(extra="forbid")
    slug: str = Field(pattern=r"^[a-z0-9][a-z0-9-]*$")
    name: str
    ticker: str | None = None
    launchpad: Literal["metadao", "star", "independent"]
    launchpad_url: HttpUrl | None = None
    mint_address: str | None = Field(default=None, min_length=32, max_length=44)
    website_url: HttpUrl | None = None
    docs_url: HttpUrl | None = None
    x_handle: str | None = None
    github_owner: str | None = None
    # None = no editor decision: collectors/category.py labels it from the evidence
    category: Literal["utility", "other"] | None = None
    launch_date: date | None = None
    status: Literal["active", "inactive", "liquidated", "removed"] = "active"
    deployer_wallet: str | None = None
    launchpad_verified: bool | None = None
    repos: list[SeedRepo] = Field(default_factory=list)
    team: list[SeedTeamMember] = Field(default_factory=list)
    notes: str | None = None
    rank: int | None = None
    evidence_score: int | None = None

    @field_validator("x_handle", "github_owner")
    @classmethod
    def strip_at(cls, v: str | None) -> str | None:
        return v.lstrip("@") if v else v


def read_seed_file(path: Path) -> list[SeedProject]:
    raw = yaml.safe_load(path.read_text()) or []
    projects = [SeedProject.model_validate(item) for item in raw]
    slugs = [p.slug for p in projects]
    dupes = {s for s in slugs if slugs.count(s) > 1}
    if dupes:
        raise ValueError(f"{path}: duplicate slugs {sorted(dupes)}")
    return projects


def merge_seeds(primary: list[SeedProject], secondary: list[SeedProject]) -> list[SeedProject]:
    """primary wins on fields it sets; secondary fills gaps. Repos/team are unioned."""
    by_slug = {p.slug: p for p in primary}
    out = list(primary)
    for sec in secondary:
        pri = by_slug.get(sec.slug)
        if pri is None:
            out.append(sec)
            continue
        merged = pri.model_copy()
        for field in SeedProject.model_fields:
            if field in ("repos", "team"):
                continue
            if getattr(merged, field) is None and getattr(sec, field) is not None:
                setattr(merged, field, getattr(sec, field))
        repo_keys = {(r.owner.lower(), r.name.lower()) for r in merged.repos}
        merged.repos = merged.repos + [
            r for r in sec.repos if (r.owner.lower(), r.name.lower()) not in repo_keys
        ]
        team_keys = {t.display_name.lower() for t in merged.team}
        merged.team = merged.team + [t for t in sec.team if t.display_name.lower() not in team_keys]
        out[out.index(pri)] = merged
    return out


def _s(v: object) -> str | None:
    return str(v) if v is not None else None


def ensure_launchpads(session: Session) -> dict[str, Launchpad]:
    out: dict[str, Launchpad] = {}
    for slug, attrs in LAUNCHPADS.items():
        lp = session.scalar(select(Launchpad).where(Launchpad.slug == slug))
        if lp is None:
            lp = Launchpad(slug=slug, **attrs)
            session.add(lp)
        else:
            for k, v in attrs.items():
                setattr(lp, k, v)
        out[slug] = lp
    session.flush()
    return out


def _find_or_create_person(session: Session, project: Project, m: SeedTeamMember) -> Person:
    """Match on a published handle first. Without one, match only within the same project:
    two founders called "Chris" on different projects are not assumed to be the same person."""
    person = None
    if m.github_username:
        person = session.scalar(
            select(Person).where(Person.github_username == m.github_username.lstrip("@"))
        )
    if person is None and m.x_handle:
        person = session.scalar(select(Person).where(Person.x_handle == m.x_handle.lstrip("@")))
    if person is None:
        person = session.scalar(
            select(Person)
            .join(ProjectPerson, ProjectPerson.person_id == Person.id)
            .where(ProjectPerson.project_id == project.id, Person.display_name == m.display_name)
        )
    if person is None:
        person = Person(display_name=m.display_name, is_anonymous=None)
        session.add(person)
    if m.x_handle and not person.x_handle:
        person.x_handle = m.x_handle.lstrip("@")
    if m.linkedin_url and not person.linkedin_url:
        person.linkedin_url = str(m.linkedin_url)
    if m.github_username and not person.github_username:
        person.github_username = m.github_username.lstrip("@")
    if m.is_anonymous is not None:
        person.is_anonymous = m.is_anonymous
    session.flush()
    return person


def upsert_project(session: Session, sp: SeedProject, launchpads: dict[str, Launchpad]) -> Project:
    project = session.scalar(select(Project).where(Project.slug == sp.slug))
    if project is None:
        project = Project(slug=sp.slug, name=sp.name, launchpad_id=launchpads[sp.launchpad].id)
        session.add(project)
    project.name = sp.name
    project.ticker = sp.ticker
    project.launchpad_id = launchpads[sp.launchpad].id
    project.launchpad_url = _s(sp.launchpad_url)
    project.mint_address = sp.mint_address
    project.website_url = _s(sp.website_url)
    project.docs_url = _s(sp.docs_url)
    project.x_handle = sp.x_handle
    project.github_owner = sp.github_owner
    if sp.category is not None:
        project.category = sp.category
    project.launch_date = sp.launch_date
    project.status = sp.status
    project.deployer_wallet = sp.deployer_wallet
    project.launchpad_verified = sp.launchpad_verified
    project.curator_notes = sp.notes
    session.flush()

    for r in sp.repos:
        existing = session.scalar(
            select(Repo).where(
                Repo.project_id == project.id, Repo.owner == r.owner, Repo.name == r.name
            )
        )
        if existing is None:
            session.add(
                Repo(
                    project_id=project.id,
                    owner=r.owner,
                    name=r.name,
                    url=f"https://github.com/{r.owner}/{r.name}",
                    is_primary=r.is_primary,
                )
            )
        else:
            existing.is_primary = r.is_primary

    for m in sp.team:
        person = _find_or_create_person(session, project, m)
        link = session.get(ProjectPerson, (project.id, person.id))
        if link is None:
            session.add(
                ProjectPerson(
                    project_id=project.id,
                    person_id=person.id,
                    role=m.role,
                    source_url=str(m.source_url),
                )
            )
        else:
            link.role = m.role
            link.source_url = str(m.source_url)
        if m.prior_experience:
            record_evidence(
                session,
                project_id=project.id,
                kind="claim",
                category="team",
                key=f"team.prior_experience:{person.id}",
                value={"person": m.display_name, "text": m.prior_experience.strip()},
                source_url=str(m.source_url),
                fetched_at=SEED_COLLECTED_AT,
                collector="seed",
                person_id=person.id,
            )
    session.flush()
    if sp.deployer_wallet and sp.launchpad_url:
        # The launchpad's claim about who deployed the token, kept as a sourced CLAIM so flags can
        # cite it. The onchain collector checks it (token.deployer).
        record_evidence(
            session,
            project_id=project.id,
            kind="claim",
            category="token",
            key="token.deployer_claim",
            value={"address": sp.deployer_wallet},
            source_url=str(sp.launchpad_url),
            fetched_at=SEED_COLLECTED_AT,
            collector="seed",
        )
    return project


def load_known_accounts(session: Session, ed: Editorial) -> int:
    """Editor-labelled addresses (from project-published sources) -> known_accounts."""
    slugs = {p.slug: p.id for p in session.scalars(select(Project)).all()}
    for a in ed.known_accounts:
        if a.project and a.project not in slugs:
            raise ValueError(f"known account {a.address}: unknown project {a.project!r}")
        row = session.get(KnownAccount, a.address) or KnownAccount(address=a.address)
        row.label = a.label
        row.project_id = slugs.get(a.project) if a.project else None
        row.source_url = str(a.source_url)
        session.add(row)
    session.flush()
    return len(ed.known_accounts)


def load_founder_checks(session: Session, ed: Editorial) -> int:
    """Editor checks of filed founder backgrounds -> `team.claim_check:...` evidence."""
    for c in ed.founder_checks:
        project = session.scalar(select(Project).where(Project.slug == c.project))
        if project is None:
            raise ValueError(f"founder check: unknown project {c.project!r}")
        person = session.scalar(
            select(Person)
            .join(ProjectPerson, ProjectPerson.person_id == Person.id)
            .where(ProjectPerson.project_id == project.id, Person.display_name == c.person)
        )
        if person is None:
            raise ValueError(f"founder check: {c.person!r} is not on {c.project!r}")
        claim_id = hashlib.sha1(c.claim.encode()).hexdigest()[:10]
        record_evidence(
            session,
            project_id=project.id,
            kind="check",
            category="team",
            key=f"team.claim_check:{person.id}:{claim_id}",
            value={"person": c.person, "claim": c.claim, "verdict": c.verdict, "note": c.note},
            source_url=str(c.source_url),
            fetched_at=datetime.combine(c.checked_on, datetime.min.time(), UTC),
            collector="editor",
            person_id=person.id,
        )
    session.flush()
    return len(ed.founder_checks)


def editor_categories(projects_path: Path, star_path: Path | None) -> set[str]:
    """Slugs whose category an editor set in the seeds. collectors/category.py leaves them alone."""
    primary = read_seed_file(projects_path)
    secondary = read_seed_file(star_path) if star_path else []
    return {sp.slug for sp in merge_seeds(primary, secondary) if sp.category is not None}


def load_seeds(
    session: Session,
    projects_path: Path,
    star_path: Path | None,
    editorial_path: Path | None = None,
) -> int:
    primary = read_seed_file(projects_path)
    secondary = read_seed_file(star_path) if star_path else []
    merged = merge_seeds(primary, secondary)
    launchpads = ensure_launchpads(session)
    for sp in merged:
        upsert_project(session, sp, launchpads)
        log(logger, "seeded project", project=sp.slug, launchpad=sp.launchpad)
    ed = read_editorial(editorial_path)
    n_accounts = load_known_accounts(session, ed)
    log(logger, "seeded known accounts", count=n_accounts)
    log(logger, "seeded founder checks", count=load_founder_checks(session, ed))
    return len(merged)
