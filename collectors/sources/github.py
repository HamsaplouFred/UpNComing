"""2a. GitHub: repo metadata, contributors, 52-week activity, commits since launch, releases and a
template-README check.

Which repos: the project's seeded repos, repos linked from its own website (found by the liveness
collector), and the most recently pushed non-fork repos of its GitHub owner (seeded `github_owner`
or an owner linked from the website). Capped per project to keep within API limits.
API docs: https://docs.github.com/en/rest (version 2022-11-28).
"""

from __future__ import annotations

import re
import time
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import quote

from sqlalchemy import select

from collectors.evidence import latest_values
from collectors.models import Project, Repo, RepoWeeklyActivity
from collectors.sources.base import Collector, Context, Skip, round_sig

NAME = "github"
API = "https://api.github.com"
MAX_REPOS_PER_PROJECT = 8
OWNER_REPOS_TO_ADD = 5

TEMPLATE_PHRASES = (
    "getting started with create react app",
    "this project was bootstrapped with [create react app]",
    "this is a [next.js](https://nextjs.org) project bootstrapped with",
    "this is a next.js project bootstrapped with",
    "this template should help get you started developing",
    "this template provides a minimal setup to get react working in vite",
    "# react + typescript + vite",
    "# react + vite",
    "this project was generated with [angular cli]",
    "welcome to your new anchor project",
    "# turborepo starter",
)
_LAST_PAGE_RE = re.compile(r'[?&]page=(\d+)[^>]*>;\s*rel="last"')


OWNER_CANDIDATES = 5  # search hits checked per name


def find_owner(get: Callable[[str], Any], project: Project) -> str | None:
    """A GitHub user or org for a project that has none on file, accepted only when its own profile
    names the project's website or X handle: a name match alone is never enough."""
    from collectors.sources.founders import points_to  # founders imports this module

    for term in sorted({t for t in (project.name, project.x_handle) if t and len(t) >= 3}):
        found = get(f"/search/users?q={quote(term)}&per_page={OWNER_CANDIDATES}")
        for hit in (found.json().get("items") or [])[:OWNER_CANDIDATES] if found.ok else []:
            acct = get(f"/users/{hit['login']}")
            if acct.ok:
                a = acct.json()
                if points_to(project, a.get("bio"), a.get("blog"), a.get("company"),
                             a.get("twitter_username")):  # fmt: skip
                    return a["login"]
    return None


def gh_headers(token: str | None, raw: bool = False) -> dict[str, str]:
    h = {
        "Accept": "application/vnd.github.raw+json" if raw else "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    if token:
        h["Authorization"] = f"Bearer {token}"
    return h


def _dt(s: str | None) -> datetime | None:
    return datetime.fromisoformat(s.replace("Z", "+00:00")) if s else None


class GitHubRateLimited(RuntimeError):
    pass


# --- pure parsers (tested on recorded fixtures) ---


def parse_repo(data: dict[str, Any]) -> dict[str, Any]:
    return {
        "full_name": data["full_name"],
        "created_at": data.get("created_at"),
        "pushed_at": data.get("pushed_at"),
        "fork": bool(data.get("fork")),
        "parent": (data.get("parent") or {}).get("full_name"),
        "is_template": bool(data.get("is_template")),
        "template_repository": (data.get("template_repository") or {}).get("full_name"),
        "archived": bool(data.get("archived")),
        "stars": round_sig(data.get("stargazers_count") or 0),
        "default_branch": data.get("default_branch"),
        "empty": (data.get("size") or 0) == 0,
    }


def parse_contributors(data: list[dict[str, Any]] | None) -> dict[str, Any]:
    humans = [
        c
        for c in (data or [])
        if c.get("type") != "Bot" and not str(c.get("login", "")).endswith("[bot]")
    ]
    return {
        "count": len(humans),
        "top": [{"login": c["login"], "contributions": c["contributions"]} for c in humans[:20]],
        "capped": len(data or []) >= 100,
    }


def parse_commit_activity(data: list[dict[str, Any]]) -> dict[str, Any]:
    weeks = sorted(data, key=lambda w: w["week"])
    active = [w for w in weeks if w["total"] > 0]
    last = active[-1]["week"] if active else None
    return {
        "commits_52w": sum(w["total"] for w in weeks),
        "active_weeks_52w": len(active),
        "commits_last_4w": sum(w["total"] for w in weeks[-4:]),
        "last_active_week": datetime.fromtimestamp(last, UTC).date().isoformat() if last else None,
    }


def count_from_link(link_header: str | None, page_items: int) -> int:
    """With per_page=1, the rel="last" page number is the total count."""
    if link_header:
        m = _LAST_PAGE_RE.search(link_header)
        if m:
            return int(m.group(1))
    return page_items


def parse_releases(data: list[dict[str, Any]]) -> dict[str, Any]:
    published = [r for r in data if not r.get("draft")]
    latest = published[0] if published else None
    return {
        "recent_count": len(published),
        "latest": (
            {
                "tag": latest.get("tag_name"),
                "name": latest.get("name"),
                "published_at": latest.get("published_at"),
                "prerelease": bool(latest.get("prerelease")),
            }
            if latest
            else None
        ),
    }


def template_readme(text: str | None) -> dict[str, Any]:
    if text is None:
        return {"has_readme": False, "template": None, "match": None}
    lowered = text.lower()
    match = next((p for p in TEMPLATE_PHRASES if p in lowered), None)
    return {"has_readme": True, "template": match is not None, "match": match}


def summarise_owner_repos(data: list[dict[str, Any]], now: datetime) -> dict[str, Any]:
    cutoff = now - timedelta(days=30)
    non_fork = [r for r in data if not r.get("fork")]
    recent = [
        r
        for r in non_fork
        if (_dt(r.get("pushed_at")) or datetime.min.replace(tzinfo=UTC)) >= cutoff
    ]
    return {
        "listed": len(data),
        "non_fork": len(non_fork),
        "non_fork_pushed_30d": len(recent),
        "archived": sum(1 for r in data if r.get("archived")),
        "repos": [
            {
                "name": r["name"],
                "fork": bool(r.get("fork")),
                "archived": bool(r.get("archived")),
                "pushed_at": r.get("pushed_at"),
            }
            for r in data[:15]
        ],
    }


# --- collector ---


class GitHubCollector(Collector):
    name = NAME

    def __init__(self, sleep: Callable[[float], None] = time.sleep):
        self.sleep = sleep

    def _get(self, ctx: Context, path: str, raw: bool = False):
        resp = ctx.http.get(
            f"{API}{path}", headers=gh_headers(ctx.settings.github_token, raw), raise_errors=False
        )
        if resp.status in (403, 429) and resp.headers.get("x-ratelimit-remaining") == "0":
            hint = "" if ctx.settings.github_token else " (no GITHUB_TOKEN set: limit is 60/hour)"
            raise GitHubRateLimited(
                f"GitHub rate limit hit; resets at {resp.headers.get('x-ratelimit-reset')}{hint}"
            )
        return resp

    def _owners_and_links(
        self, ctx: Context, project: Project
    ) -> tuple[set[str], set[tuple[str, str]]]:
        owners: set[str] = set()
        repos: set[tuple[str, str]] = set()
        if project.github_owner:
            owners.add(project.github_owner)
        for value in latest_values(ctx.session, project.id, "code.github_links:").values():
            for link in value.get("links", []):
                owner, _, name = link.partition("/")
                if name:
                    repos.add((owner, name))
                else:
                    owners.add(owner)
        return owners, repos

    def _ensure_repo(self, ctx: Context, project: Project, owner: str, name: str) -> Repo:
        repo = ctx.session.scalar(
            select(Repo).where(
                Repo.project_id == project.id, Repo.owner.ilike(owner), Repo.name.ilike(name)
            )
        )
        if repo is None:
            repo = Repo(
                project_id=project.id,
                owner=owner,
                name=name,
                url=f"https://github.com/{owner}/{name}",
                is_primary=False,
            )
            ctx.session.add(repo)
            ctx.session.flush()
        return repo

    def collect(self, ctx: Context, project: Project) -> None:
        owners, linked = self._owners_and_links(ctx, project)
        has_repos = ctx.session.scalar(
            select(Repo.id).where(Repo.project_id == project.id).limit(1)
        )
        if not owners and not linked and not has_repos:
            found = find_owner(lambda path: self._get(ctx, path), project)
            if found:
                project.github_owner = found
                owners.add(found)
                ctx.record(
                    project,
                    kind="check",
                    category="code",
                    key="code.github_owner_found",
                    value={"owner": found, "how": "its profile names the project's site or X"},
                    source_url=f"https://github.com/{found}",
                    collector=NAME,
                )
        for owner, name in linked:
            self._ensure_repo(ctx, project, owner, name)

        for owner in sorted(owners):
            resp = self._get(ctx, f"/users/{owner}/repos?per_page=100&sort=pushed&type=owner")
            source = f"https://github.com/{owner}"
            if resp.status == 404:
                ctx.record(
                    project,
                    kind="check",
                    category="code",
                    key=f"code.github_owner:{owner}",
                    value={"exists": False},
                    source_url=source,
                    collector=NAME,
                )
                continue
            if not resp.ok:
                raise RuntimeError(f"GitHub owner {owner}: HTTP {resp.status}")
            data = resp.json()
            summary = summarise_owner_repos(data, ctx.now)
            ctx.record(
                project,
                kind="check",
                category="code",
                key=f"code.github_owner:{owner}",
                value={"exists": True, **summary},
                source_url=source,
                collector=NAME,
            )
            candidates = [r for r in data if not r.get("fork") and not r.get("archived")]
            for r in candidates[:OWNER_REPOS_TO_ADD]:
                self._ensure_repo(ctx, project, owner, r["name"])

        repos = ctx.session.scalars(
            select(Repo)
            .where(Repo.project_id == project.id)
            .order_by(Repo.is_primary.desc(), Repo.id)
        ).all()
        if not repos and not owners:
            raise Skip("no GitHub repos or owner found")
        for repo in repos[:MAX_REPOS_PER_PROJECT]:
            self._collect_repo(ctx, project, repo)

    def _collect_repo(self, ctx: Context, project: Project, repo: Repo) -> None:
        full = f"{repo.owner}/{repo.name}"
        url = repo.url

        def rec(key: str, value: dict[str, Any], source: str = url) -> None:
            ctx.record(
                project,
                kind="check",
                category="code",
                key=f"{key}:{full}",
                value=value,
                source_url=source,
                collector=NAME,
                repo_id=repo.id,
            )

        meta = self._get(ctx, f"/repos/{full}")
        if meta.status == 404:
            rec("code.repo", {"exists": False})
            return
        if not meta.ok:
            raise RuntimeError(f"GitHub repo {full}: HTTP {meta.status}")
        info = parse_repo(meta.json())
        rec("code.repo", {"exists": True, **info})

        contrib = self._get(ctx, f"/repos/{full}/contributors?per_page=100")
        if contrib.status in (200, 204):
            rec(
                "code.contributors",
                parse_contributors(contrib.json() if contrib.text else []),
                f"{url}/graphs/contributors",
            )

        activity = None
        for attempt in range(4):  # 202 = GitHub is still computing the stats
            activity = self._get(ctx, f"/repos/{full}/stats/commit_activity")
            if activity.status != 202:
                break
            self.sleep(2 * (attempt + 1))
        if activity is not None and activity.status == 200 and activity.text:
            weeks = activity.json()
            for w in weeks:
                ctx.session.merge(
                    RepoWeeklyActivity(
                        repo_id=repo.id,
                        week_start=datetime.fromtimestamp(w["week"], UTC).date(),
                        commits=w["total"],
                        unique_authors=None,
                        source_url=f"{url}/graphs/commit-activity",
                        fetched_at=ctx.now,
                    )
                )
            rec(
                "code.commit_activity",
                parse_commit_activity(weeks),
                f"{url}/graphs/commit-activity",
            )

        if project.launch_date:
            since = f"{project.launch_date.isoformat()}T00:00:00Z"
            commits = self._get(ctx, f"/repos/{full}/commits?since={since}&per_page=1")
            if commits.status == 409:  # empty repository
                count = 0
            elif commits.ok:
                count = count_from_link(commits.headers.get("link"), len(commits.json()))
            else:
                count = None
            if count is not None:
                rec(
                    "code.commits_since_launch",
                    {"count": count, "since": project.launch_date.isoformat()},
                    f"{url}/commits?since={since}",
                )

        releases = self._get(ctx, f"/repos/{full}/releases?per_page=10")
        if releases.ok:
            rec("code.releases", parse_releases(releases.json()), f"{url}/releases")

        readme = self._get(ctx, f"/repos/{full}/readme", raw=True)
        rec("code.readme", template_readme(readme.text if readme.ok else None))
