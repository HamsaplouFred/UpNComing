"""2b. Founders: people linked to the project through the seed data or the project's own pages.

Missing handles are filled in, and only when the account itself points back to the project:
  - a GitHub profile's own `twitter_username` gives the X handle
  - a name search on X or GitHub is accepted only for a profile whose bio, link or company names
    the project's X handle, website or GitHub owner (namesakes never match)

For each person with a GitHub username: account age, top non-fork repos, the organisations they
publicly belong to (with each one's newest push, so earlier work shows as active or quiet), their
public activity across all of GitHub in the last 90 days, and whether they appear among the
contributors of the project's repos (read from the GitHub collector's evidence).
"""

from __future__ import annotations

from collections import Counter
from typing import Any
from urllib.parse import quote, urlparse

from sqlalchemy import select

from collectors.evidence import latest_values
from collectors.models import Person, Project, ProjectPerson
from collectors.sources.base import Collector, Context, Skip
from collectors.sources.github import API, GitHubRateLimited, gh_headers

NAME = "founders"
XQUIK = "https://xquik.com/api/v1/x"
CANDIDATES = 3  # name-search profiles checked per person


def project_marks(project: Project) -> list[str]:
    """Strings only this project's own accounts would carry: its X handle, website, GitHub owner."""
    site = (urlparse(project.website_url or "").hostname or "").removeprefix("www.")
    marks = [project.x_handle, site, project.github_owner and f"github.com/{project.github_owner}"]
    return [m.lower() for m in marks if m and len(m) >= 4]


def points_to(project: Project, *texts: str | None) -> bool:
    blob = " ".join(t for t in texts if t).lower()
    return any(m in blob for m in project_marks(project))


def activity(events: list[dict[str, Any]]) -> dict[str, Any]:
    """A summary of someone's public GitHub events (GitHub keeps 90 days, up to 300 events)."""
    repos = Counter(e["repo"]["name"] for e in events if e.get("repo"))
    return {
        "events": len(events),
        "last_active": max((e.get("created_at") for e in events), default=None),
        "by_type": dict(Counter(e.get("type") for e in events).most_common()),
        "repos": [{"name": r, "events": n} for r, n in repos.most_common(10)],
    }


def parse_account(data: dict[str, Any]) -> dict[str, Any]:
    return {
        "login": data["login"],
        "type": data.get("type"),
        "created_at": data.get("created_at"),
        "public_repos": data.get("public_repos"),
        # self-described on their GitHub profile: shown as what they say, not as checked history
        "name": data.get("name"),
        "company": data.get("company"),
        "bio": data.get("bio"),
        "blog": data.get("blog") or None,
        "location": data.get("location"),
        "followers": data.get("followers"),
    }


def top_repos(data: list[dict[str, Any]], n: int = 5) -> list[dict[str, Any]]:
    own = [r for r in data if not r.get("fork")]
    own.sort(key=lambda r: (r.get("stargazers_count") or 0, r.get("pushed_at") or ""), reverse=True)
    return [
        {
            "name": r["full_name"],
            "stars": r.get("stargazers_count") or 0,
            "created_at": r.get("created_at"),
            "pushed_at": r.get("pushed_at"),
        }
        for r in own[:n]
    ]


ORGS_CHECKED = 5  # organisations per person; each costs one GitHub call


def org_history(org: str, repos: list[dict[str, Any]]) -> dict[str, Any]:
    """One organisation a person publicly belongs to: its newest pushed public repos. Whether it is
    still active is worked out at display time from last_push, so the record doesn't age."""
    own = [r for r in repos if not r.get("fork")]
    pushes = [r["pushed_at"] for r in own if r.get("pushed_at")]
    return {
        "login": org,
        "url": f"https://github.com/{org}",
        "last_push": max(pushes, default=None),
        "recent_repos": [r["full_name"] for r in own[:3]],
        "repos_seen": len(own),
    }


def commits_to_project(
    login: str, contributor_evidence: dict[str, dict[str, Any]]
) -> dict[str, Any]:
    """contributor_evidence: {"code.contributors:owner/repo": value} for the project's repos."""
    if not contributor_evidence:
        return {"in_any": None, "repos": [], "checked_repos": 0}
    hits = []
    for key, value in sorted(contributor_evidence.items()):
        for c in value.get("top", []):
            if c["login"].lower() == login.lower():
                hits.append({"repo": key.split(":", 1)[1], "contributions": c["contributions"]})
    capped = any(v.get("capped") for v in contributor_evidence.values())
    # A miss in a capped (100+) contributor list is not proof of absence.
    in_any: bool | None = True if hits else (None if capped else False)
    return {"in_any": in_any, "repos": hits, "checked_repos": len(contributor_evidence)}


def _find_github(ctx: Context, project: Project, person: Person, headers: dict) -> None:
    if person.x_handle:  # same login on GitHub, and that profile names the same X handle
        own = ctx.http.get(f"{API}/users/{quote(person.x_handle)}", headers=headers,
                           raise_errors=False)  # fmt: skip
        if own.ok and (own.json().get("twitter_username") or "").lower() == person.x_handle.lower():
            person.github_username = own.json()["login"]
            return
    q = quote(f'"{person.display_name}" in:name type:user')
    found = ctx.http.get(f"{API}/search/users?q={q}&per_page={CANDIDATES}", headers=headers,
                         raise_errors=False)  # fmt: skip
    for hit in (found.json().get("items") or [])[:CANDIDATES] if found.ok else []:
        acct = ctx.http.get(f"{API}/users/{hit['login']}", headers=headers, raise_errors=False)
        if acct.ok:
            a = acct.json()
            if points_to(project, a.get("bio"), a.get("blog"), a.get("company"),
                         a.get("twitter_username")):  # fmt: skip
                person.github_username = a["login"]
                return


def _find_x(ctx: Context, project: Project, person: Person) -> None:
    key = ctx.settings.xquik_api_key
    if not key:
        return
    resp = ctx.http.get(f"{XQUIK}/users/search?q={quote(person.display_name)}",
                        headers={"x-api-key": key}, raise_errors=False)  # fmt: skip
    for u in (resp.json().get("users") or [])[:CANDIDATES] if resp.ok else []:
        links = " ".join(str(x.get("url")) for x in (u.get("contactInfo") or {}).get("links", []))
        if points_to(project, u.get("description"), u.get("url"), links):
            person.x_handle = u["username"]
            return


def fill_handles(ctx: Context, project: Project, headers: dict) -> None:
    """Look up missing GitHub/X handles for the project's named, non-anonymous people."""
    people = ctx.session.scalars(
        select(Person)
        .join(ProjectPerson, ProjectPerson.person_id == Person.id)
        .where(ProjectPerson.project_id == project.id)
    ).all()
    for person in people:
        if person.is_anonymous or len(person.display_name or "") < 3:
            continue
        if not person.github_username:
            _find_github(ctx, project, person, headers)
        if not person.x_handle:
            _find_x(ctx, project, person)
    ctx.session.flush()


class FoundersCollector(Collector):
    name = NAME

    def collect(self, ctx: Context, project: Project) -> None:
        headers = gh_headers(ctx.settings.github_token)
        fill_handles(ctx, project, headers)
        people = ctx.session.execute(
            select(Person, ProjectPerson)
            .join(ProjectPerson, ProjectPerson.person_id == Person.id)
            .where(ProjectPerson.project_id == project.id, Person.github_username.is_not(None))
        ).all()
        if not people:
            raise Skip("no team member with a published GitHub username")
        contributors = latest_values(ctx.session, project.id, "code.contributors:")
        for person, _link in people:
            login = person.github_username
            source = f"https://github.com/{login}"
            acct = ctx.http.get(f"{API}/users/{login}", headers=headers, raise_errors=False)
            if acct.status in (403, 429) and acct.headers.get("x-ratelimit-remaining") == "0":
                raise GitHubRateLimited("GitHub rate limit hit")
            if acct.status == 404:
                ctx.record(
                    project,
                    kind="check",
                    category="team",
                    key=f"team.github_account:{login}",
                    value={"exists": False},
                    source_url=source,
                    collector=NAME,
                    person_id=person.id,
                )
                continue
            if not acct.ok:
                raise RuntimeError(f"GitHub user {login}: HTTP {acct.status}")
            twitter = acct.json().get("twitter_username")
            if twitter and not person.x_handle:
                person.x_handle = twitter  # they published it on their own GitHub profile
            ctx.record(
                project,
                kind="check",
                category="team",
                key=f"team.github_account:{login}",
                value={"exists": True, **parse_account(acct.json())},
                source_url=source,
                collector=NAME,
                person_id=person.id,
            )

            repos = ctx.http.get(
                f"{API}/users/{login}/repos?per_page=100&sort=pushed&type=owner",
                headers=headers,
                raise_errors=False,
            )
            if repos.ok:
                ctx.record(
                    project,
                    kind="check",
                    category="team",
                    key=f"team.github_top_repos:{login}",
                    value={"repos": top_repos(repos.json())},
                    source_url=f"{source}?tab=repositories",
                    collector=NAME,
                    person_id=person.id,
                )

            orgs = ctx.http.get(f"{API}/users/{login}/orgs", headers=headers, raise_errors=False)
            if orgs.ok:
                history = []
                for org in [o["login"] for o in orgs.json() if o.get("login")][:ORGS_CHECKED]:
                    r = ctx.http.get(
                        f"{API}/orgs/{org}/repos?per_page=10&sort=pushed&type=public",
                        headers=headers,
                        raise_errors=False,
                    )
                    history.append(org_history(org, r.json() if r.ok else []))
                ctx.record(
                    project, kind="check", category="team", key=f"team.github_orgs:{login}",
                    value={"orgs": history}, source_url=source, collector=NAME,
                    person_id=person.id,
                )  # fmt: skip

            events = ctx.http.get(
                f"{API}/users/{login}/events/public?per_page=100",
                headers=headers,
                raise_errors=False,
            )
            if events.ok:
                ctx.record(
                    project, kind="check", category="team", key=f"team.github_activity:{login}",
                    value=activity(events.json()), source_url=source, collector=NAME,
                    person_id=person.id,
                )  # fmt: skip

            ctx.record(
                project,
                kind="check",
                category="team",
                key=f"team.commits_to_project:{login}",
                value=commits_to_project(login, contributors),
                source_url=source,
                collector=NAME,
                person_id=person.id,
            )
