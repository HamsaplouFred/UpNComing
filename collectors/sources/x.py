"""X (Twitter) through Xquik's API: each project's own account, everything other people post about
it, and wider feed searches (launchpads, futarchy, raises) where early talk about projects shows up.

Posts land in the `posts` table; per project the collector also writes two evidence rows:
  social.x_profile   the project's own account (followers, age, activity)
  social.x_chatter   the last 7 days of posts about it: how many, from how many accounts, how much
                     engagement, how many from new or automated accounts, sentiment, top posts
Xquik bills per post returned, so every search asks only for posts newer than the last one stored.

Searches run as Xquik background jobs ("extractions"), JOBS_AT_ONCE at a time: its live search
endpoint answered "busy" to 8 of 9 test requests on 2026-12-04, while jobs finished every time.
"""

from __future__ import annotations

import re
import time
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import quote, urlparse

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from collectors.http import Http, HttpError
from collectors.models import Person, Post, Project, ProjectPerson
from collectors.sources.base import Collector, Context, Skip, round_sig

NAME = "x"
API = "https://xquik.com/api/v1/x"
PER_SEARCH = 100  # most posts one search returns (and bills)
TIMEOUT_S = 60  # per HTTP call; Xquik can be slow to answer
EXTRACTIONS = "https://xquik.com/api/v1/extractions"
JOBS_AT_ONCE = 20  # search jobs running in parallel
FEED_FAIL_SHARE = 0.5  # more than this share of feed searches failing fails the job
JOB_WAIT_S = 240  # max seconds to wait per batch; still-running jobs are harvested next run
RECENT_EXTRACTION_AGE = timedelta(hours=6)  # window for harvesting/resuming prior Xquik jobs
RECENT_DONE_SKIP = timedelta(hours=1)  # don't re-queue a query that just finished
PENDING_PREFIX = "pending:"
POLL_GAP_S = 3.0
WINDOW = timedelta(days=7)
NEW_ACCOUNT = timedelta(days=90)
CONTEXT = "(solana OR metadao OR futarchy OR star.fun OR ICO OR raise)"
# Wider searches for talk about raises before (or without) a project's own account saying anything.
SOL = "(solana OR $SOL OR #solana)"
FEED_QUERIES = (
    # the launchpads and their mechanism
    "metadao",
    "futarchy",
    '"decision market" OR "decision markets"',
    '"ownership coin" OR "ownership coins"',
    '"star.fun" OR "on star.fun" OR "starlaunch"',
    '"metadao raise" OR "metadao ico" OR "metadao launch" OR "launching on metadao"',
    '"star raise" OR "raising on star" OR "launching on star"',
    # raises and launches anywhere on Solana: where upcoming projects get talked about first
    f'(ICO OR "token sale" OR presale OR "public sale") {SOL}',
    f'(raising OR "raise opens" OR "raise closes" OR oversubscribed OR "commitments") {SOL} token',
    f'("launching soon" OR "TGE" OR "token launch" OR "airdrop") {SOL}',
    f'("pre-seed" OR "seed round" OR "backed by" OR "led by") {SOL} startup',
    f"(whitelist OR allowlist OR waitlist) {SOL} launch",
    # trouble: exploits, rugs and scam claims around these raises
    f"(exploit OR hacked OR rug OR rugged OR scam OR drained) (metadao OR star.fun OR {SOL})",
)
ALPHA_ACCOUNTS = 40  # most-active outside accounts whose new posts are pulled every run
ALPHA_PER_QUERY = 12  # handles per from:(...) search, to stay well under the query length limit
FOUNDER_POSTS = 10  # newest posts read per founder per run; Xquik bills each one
FOUNDERS_PER_CALL = 50
# someone else's platform: a project "site" here would match every link to it (KHO's was google.com)
SHARED_HOSTS = {
    "google.com", "x.com", "twitter.com", "t.me", "telegram.me", "discord.gg", "discord.com",
    "linktr.ee", "github.com", "medium.com", "youtube.com", "tiktok.com", "instagram.com",
    "facebook.com", "linkedin.com", "notion.so",
}  # fmt: skip
_CONTEXT_RE = re.compile(r"\b(solana|metadao|futarchy|star\.fun|ico|raise)", re.I)  # = CONTEXT
_GITHUB_RE = re.compile(r"github\.com/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))(?![A-Za-z0-9-])", re.I)
_BOUNDS_RE = re.compile(r"(?:\s+(?:since_id|within_time):\S+)+$")


class XquikError(Exception):
    pass


def _get(http: Http, key: str, path: str) -> dict[str, Any]:
    resp = http.get(f"{API}{path}", headers={"x-api-key": key}, raise_errors=False)
    if not resp.ok:
        raise XquikError(f"{path.split('?')[0]}: {resp.status} {resp.error or resp.text[:120]}")
    return resp.json()


def _ts(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return datetime.strptime(value, "%a %b %d %H:%M:%S %z %Y")  # X's legacy format


def _as_tweet(row: dict[str, Any]) -> dict[str, Any]:
    """An extraction result row in the shape of a search result, which store() reads."""
    extra = row.get("enrichmentData") or {}
    user, tweet = extra.get("user") or {}, extra.get("tweet") or {}
    return {
        "id": row.get("tweetId"),
        "text": row.get("tweetText") or "",
        "createdAt": row.get("tweetCreatedAt"),
        "author": {
            "username": row.get("xUsername"),
            "name": row.get("xDisplayName"),
            "followers": row.get("xFollowersCount"),
            "createdAt": user.get("accountCreatedAt"),
            "isBlueVerified": row.get("xVerified"),
        },
        "likeCount": tweet.get("likeCount"),
        "retweetCount": tweet.get("retweetCount"),
        "replyCount": tweet.get("replyCount"),
        "quoteCount": tweet.get("quoteCount"),
        "viewCount": tweet.get("viewCount"),
    }


def _start(http: Http, key: str, query: str, since_id: str | None) -> str:
    body: dict[str, Any] = {
        "toolType": "tweet_search_extractor",
        "searchQuery": query,
        "queryType": "Latest",
        "resultsLimit": PER_SEARCH,
    }
    if since_id:
        body["sinceId"] = since_id
    else:
        body["withinTime"] = f"{WINDOW.days}d"
    return http.post_json(EXTRACTIONS, body, {"x-api-key": key}, cache=False)["id"]


def _poll(http: Http, key: str, job: str) -> tuple[str, list[dict[str, Any]]]:
    """("running", []), ("done", tweets) or ("failed: why", [])."""
    rows: list[dict[str, Any]] = []
    after = ""
    while True:
        url = f"{EXTRACTIONS}/{job}?limit=1000&outputMode=full" + (
            f"&after={quote(after)}" if after else ""
        )
        resp = http.get(url, headers={"x-api-key": key}, raise_errors=False, cache=False)
        if not resp.ok:
            return f"failed: {resp.status} {resp.error or resp.text[:160]}", []
        data = resp.json()
        info = data.get("job") or {}
        if info.get("status") == "running":
            return "running", []
        if info.get("status") not in ("completed", "partial_failure"):
            return f"failed: job {info.get('status')} ({info.get('completionReason')})", []
        rows += data.get("results") or []
        after = data.get("nextCursor") or ""
        if not (data.get("hasMore") and after):
            return "done", [_as_tweet(r) for r in rows if r.get("tweetId") and r.get("xUsername")]


def _query_key(query: str) -> str:
    """Normalise a search query so Xquik's stored searchQuery (which appends since_id/within_time
    and may wrap OR-queries in outer parentheses) matches the query we submitted."""
    q = _BOUNDS_RE.sub("", query.strip()).strip()
    if len(q) >= 2 and q[0] == "(" and q[-1] == ")":
        depth = 0
        for i, ch in enumerate(q):
            depth += (ch == "(") - (ch == ")")
            if depth == 0 and i < len(q) - 1:
                return q
        if depth == 0:
            return q[1:-1].strip()
    return q


def _recent_extractions(
    http: Http, key: str, wanted: set[str]
) -> tuple[dict[str, tuple[list[dict[str, Any]], datetime | None]], dict[str, str], int]:
    """Inspect recent Xquik extractions so slow keyword jobs that finished between runs are
    harvested instead of lost, and still-running jobs are resumed instead of replaced.
    Returns (completed_by_key -> (tweets, completed_at), running_by_key -> job_id, active_running).
    """
    resp = http.get(
        f"{EXTRACTIONS}?limit=100", headers={"x-api-key": key}, raise_errors=False, cache=False
    )
    if not resp.ok:
        return {}, {}, 0
    try:
        items = resp.json().get("extractions")
    except ValueError:
        return {}, {}, 0
    if not isinstance(items, list):
        return {}, {}, 0
    cutoff = datetime.now(UTC) - RECENT_EXTRACTION_AGE
    completed: dict[str, tuple[list[dict[str, Any]], datetime | None]] = {}
    running: dict[str, str] = {}
    active_running = 0
    for item in items:
        if item.get("toolType") != "tweet_search_extractor":
            continue
        created = _ts(item.get("createdAt"))
        if created and created < cutoff:
            continue
        status = item.get("status")
        jid = item.get("id")
        if not jid:
            continue
        if status == "running":
            active_running += 1
            detail = http.get(
                f"{EXTRACTIONS}/{jid}?limit=1&outputMode=full",
                headers={"x-api-key": key},
                raise_errors=False,
                cache=False,
            )
            if not detail.ok:
                continue
            info = detail.json().get("job") or {}
            qkey = _query_key(info.get("searchQuery") or "")
            if qkey in wanted and qkey not in running:
                running[qkey] = jid
        elif status in ("completed", "partial_failure") and (item.get("totalResults") or 0) > 0:
            detail = http.get(
                f"{EXTRACTIONS}/{jid}?limit=1000&outputMode=full",
                headers={"x-api-key": key},
                raise_errors=False,
                cache=False,
            )
            if not detail.ok:
                continue
            data = detail.json()
            info = data.get("job") or {}
            qkey = _query_key(info.get("searchQuery") or "")
            if qkey not in wanted or qkey in completed:
                continue
            rows = list(data.get("results") or [])
            after = data.get("nextCursor") or ""
            while data.get("hasMore") and after:
                page = http.get(
                    f"{EXTRACTIONS}/{jid}?limit=1000&outputMode=full&after={quote(after)}",
                    headers={"x-api-key": key},
                    raise_errors=False,
                    cache=False,
                )
                if not page.ok:
                    break
                data = page.json()
                rows += data.get("results") or []
                after = data.get("nextCursor") or ""
            tweets = [_as_tweet(r) for r in rows if r.get("tweetId") and r.get("xUsername")]
            completed[qkey] = (tweets, _ts(info.get("completedAt") or item.get("completedAt")))
    return completed, running, active_running


def search_many(
    http: Http, key: str, searches: list[tuple[str, str | None]]
) -> tuple[dict[int, list[dict[str, Any]]], dict[int, str]]:
    """Run (query, newer-than id) searches as background jobs, up to JOBS_AT_ONCE at once.
    Harvests recently completed jobs and resumes still-running jobs for the same queries so slow
    Xquik extractions finish across runs instead of being canceled. Returns (posts by search
    index, error or pending note by search index)."""
    if not searches:
        return {}, {}
    found: dict[int, list[dict[str, Any]]] = {}
    failed: dict[int, str] = {}
    qkeys = [_query_key(q) for q, _ in searches]
    prev_done, prev_running, active_running = _recent_extractions(http, key, set(qkeys))
    now = datetime.now(UTC)
    waiting: list[int] = []
    running: dict[int, str] = {}  # search index -> job id
    effective_since: dict[int, str | None] = {}
    reused_running = 0
    for i, (_query, since_id) in enumerate(searches):
        qk = qkeys[i]
        eff_since = since_id
        if qk in prev_done:
            harvested, done_at = prev_done[qk]
            if harvested:
                found[i] = list(harvested)
                max_id = max((t["id"] for t in harvested if t.get("id")), key=int, default=None)
                if max_id and (eff_since is None or int(max_id) > int(eff_since)):
                    eff_since = max_id
            if done_at and now - done_at < RECENT_DONE_SKIP:
                continue  # just finished: harvested above, no need to re-queue yet
        effective_since[i] = eff_since
        if qk in prev_running:
            running[i] = prev_running[qk]
            reused_running += 1
        else:
            waiting.append(i)
    other_running = max(0, active_running - reused_running)
    deadline = time.monotonic() + JOB_WAIT_S
    while waiting or running:
        while waiting and (other_running + len(running)) < JOBS_AT_ONCE:
            i = waiting.pop(0)
            try:
                running[i] = _start(http, key, searches[i][0], effective_since[i])
            except HttpError as exc:
                failed[i] = f"start: {exc.response.status} {exc.response.text[:160]}"
        for i, job in list(running.items()):
            state, tweets = _poll(http, key, job)
            if state == "running":
                continue
            del running[i]
            if state == "done":
                found[i] = found.get(i, []) + tweets
            else:
                failed[i] = state
        if not running and not waiting:
            break
        if time.monotonic() >= deadline or (not running and other_running >= JOBS_AT_ONCE):
            for i in running:
                failed[i] = f"{PENDING_PREFIX} still running on Xquik"
            for i in waiting:
                failed[i] = f"{PENDING_PREFIX} deferred while Xquik queue is busy"
            break
        if running:
            time.sleep(POLL_GAP_S)
    return found, failed


def looks_like_full_name(name: str | None) -> bool:
    """A searchable person name: two or more words, not a handle or a nickname."""
    words = (name or "").split()
    return len(words) >= 2 and all(w[:1].isalpha() for w in words)


def distinctive_name(name: str) -> bool:
    """A name that can identify a project on its own: two or more different words or a digit
    ("Rip Cars", "1609SAT"). One plain word ("Over", "Cope", or the launchpad "MetaDAO") is too
    often an ordinary word or a launchpad named in passing; those projects need a handle, ticker,
    site or team handle."""
    return len({w.lower() for w in re.findall(r"[A-Za-z0-9]+", name)}) >= 2 or any(
        c.isdigit() for c in name
    )


def site_domain(project: Project) -> str:
    """The project's own site as written in posts, or "" when it has none of its own."""
    site = (urlparse(project.website_url or "").hostname or "").removeprefix("www.")
    return "" if site in SHARED_HOSTS else site


def names_project(text: str, project: Project, people: Sequence[Person] = ()) -> bool:
    """Whether a post really names the project: its @handle, $TICKER, mint, site or a team
    member's @handle, or a distinctive name next to a crypto-launch word. Xquik's search also
    returns loose matches (a word in a linked page, "raised" for "raise"), so each result of
    project_query is checked against its text before it is linked."""
    low = text.lower()
    handles = [h.lower() for h in (project.x_handle, *(p.x_handle for p in people)) if h]
    if any(re.search(rf"@{re.escape(h)}\b", low) for h in handles):
        return True
    if project.mint_address and project.mint_address in text:
        return True
    ticker = (project.ticker or "").lower()
    if len(ticker) >= 3 and re.search(rf"\${re.escape(ticker)}\b", low):
        return True
    site = site_domain(project)
    if site and re.search(rf"(?<![\w-]){re.escape(site)}\b", low):
        return True
    name = rf"(?<!\w){re.escape(project.name.lower())}(?!\w)"
    return distinctive_name(project.name) and bool(re.search(name, low) and _CONTEXT_RE.search(low))


def project_query(project: Project, people: Sequence[Person] = ()) -> str:
    """Posts naming the project by @handle, $TICKER, website or name, or naming one of its team
    by @handle or full name, not from its own account. Tickers and names are common words, so
    they only count next to a crypto-launch word, and a one-word name is not searched at all."""
    parts = []
    named = distinctive_name(project.name)
    if project.x_handle:
        parts.append(f"@{project.x_handle}")
    # a founder's name counts only next to the project itself: "Bill Lee" alone could be anyone
    ties = ([f'"{project.name}"'] if named else []) + (
        [f"@{project.x_handle}"] if project.x_handle else []
    )
    if project.ticker and len(project.ticker) >= 3:
        ties.append(f"${project.ticker}")
    for person in people:
        if person.x_handle:
            parts.append(f"@{person.x_handle}")
        if ties and looks_like_full_name(person.display_name) and not person.is_anonymous:
            parts.append(f'("{person.display_name}" ({" OR ".join(ties)}))')
    site = site_domain(project)
    if site:
        parts.append(f'"{site}"')
    if project.ticker and len(project.ticker) >= 3:
        parts.append(f"(${project.ticker} {CONTEXT})")
    if named:
        parts.append(f'("{project.name}" {CONTEXT})')
    if not parts:
        return ""
    q = " OR ".join(parts)
    return f"({q}) -from:{project.x_handle}" if project.x_handle else q


def store(session: Session, tweets: list[dict[str, Any]], project_id: int | None, how: str) -> int:
    """Insert new posts; returns how many were new. A feed post seen again for a project is
    linked to that project."""
    new = 0
    for t in tweets:
        author = t.get("author") or {}
        if not t.get("id") or not author.get("username"):
            continue
        row = session.scalar(select(Post).where(Post.source == "x", Post.external_id == t["id"]))
        if row is not None:
            if row.project_id is None and project_id is not None:
                row.project_id = project_id
            continue
        session.add(
            Post(
                source="x",
                external_id=t["id"],
                project_id=project_id,
                matched_by=how[:128],
                url=f"https://x.com/{author['username']}/status/{t['id']}",
                text=t.get("text") or "",
                posted_at=_ts(t.get("createdAt")) or datetime.now(UTC),
                author_handle=author["username"][:64],
                author_name=(author.get("name") or "")[:256] or None,
                author_followers=author.get("followers"),
                author_created_at=_ts(author.get("createdAt")),
                author_verified=author.get("isBlueVerified") or author.get("verified"),
                author_automated=author.get("isAutomated"),
                likes=t.get("likeCount"),
                reposts=t.get("retweetCount"),
                replies=t.get("replyCount"),
                quotes=t.get("quoteCount"),
                views=t.get("viewCount"),
            )
        )
        new += 1
    session.flush()
    return new


def newest_id(session: Session, *, project_id: int | None = None, how: str) -> str | None:
    q = select(Post.external_id).where(Post.source == "x", Post.matched_by == how)
    if project_id is not None:
        q = q.where(Post.project_id == project_id)
    ids = session.scalars(q).all()
    return max(ids, key=int) if ids else None  # X ids grow over time


def match_project(text: str, projects: list[Project]) -> int | None:
    """Link a feed post to a tracked project by @handle, $TICKER or mint address."""
    lowered = text.lower()
    for p in projects:
        if p.x_handle and re.search(rf"@{re.escape(p.x_handle.lower())}\b", lowered):
            return p.id
        if p.mint_address and p.mint_address in text:
            return p.id
        if p.ticker and len(p.ticker) >= 3 and re.search(rf"\${re.escape(p.ticker)}\b", text):
            return p.id
    return None


def alpha_accounts(session: Session, now: datetime) -> list[str]:
    """Outside accounts that keep posting about tracked projects or raise news: the people worth
    following. Ranked by how many such posts they made in 30 days, then by followers."""
    rows = session.execute(
        select(Post.author_handle, func.count(), func.max(Post.author_followers))
        .where(
            Post.posted_at >= now - timedelta(days=30),
            (Post.project_id.is_not(None)) | (Post.signal.is_(True)),
        )
        .group_by(Post.author_handle)
        .having(func.count() >= 2)
        .order_by(func.count().desc(), func.max(Post.author_followers).desc())
        .limit(ALPHA_ACCOUNTS)
    ).all()
    own = {p.lower() for p in session.scalars(select(Project.x_handle)).all() if p}
    return [h for h, _, _ in rows if h.lower() not in own]


def team(session: Session, project_id: int) -> list[Person]:
    return list(
        session.scalars(
            select(Person)
            .join(ProjectPerson, ProjectPerson.person_id == Person.id)
            .where(ProjectPerson.project_id == project_id)
        ).all()
    )


def github_from_profile(user: dict[str, Any]) -> str | None:
    """A GitHub username the person published on their own X profile: bio, link or contact links."""
    links = [
        str(link.get("url") or "") for link in (user.get("contactInfo") or {}).get("links", [])
    ]
    blob = " ".join([user.get("description") or "", user.get("url") or "", *links])
    m = _GITHUB_RE.search(blob)
    return m.group(1) if m and m.group(1).lower() not in ("orgs", "sponsors", "features") else None


def founder_timelines(session: Session, http: Http, key: str) -> tuple[int, list[str]]:
    """Each founder's own newest posts, read from their timeline (a from: search missed them).
    A post is linked to a project only when it names one."""
    handles = founder_handles(session)
    projects = list(session.scalars(select(Project)).all())
    session.commit()  # no transaction held while Xquik answers (see scan_feeds)
    new, failed = 0, []
    for i in range(0, len(handles), FOUNDERS_PER_CALL):
        batch = ",".join(handles[i : i + FOUNDERS_PER_CALL])
        try:
            data = _get(
                http, key, f"/users/batch/tweets?usernames={quote(batch)}&pageSize={FOUNDER_POSTS}"
            )
        except XquikError as exc:
            failed.append(f"founder timelines: {exc}")
            continue
        for t in data.get("tweets") or []:
            handle = ((t.get("author") or {}).get("username") or "").lower()
            new += store(
                session, [t], match_project(t.get("text") or "", projects), f"founder:{handle}"
            )
    session.commit()
    return new, failed


def founder_handles(session: Session) -> list[str]:
    """X handles of people the project or launchpad named as team: their own posts are part of
    their history (what they shipped, said, and promoted before)."""
    rows = session.scalars(
        select(Person.x_handle).join(ProjectPerson, ProjectPerson.person_id == Person.id)
    ).all()
    return sorted({h for h in rows if h}, key=str.lower)


def _from_queries(handles: list[str], how: str) -> list[tuple[str, str]]:
    return [
        (" OR ".join(f"from:{h}" for h in handles[i : i + ALPHA_PER_QUERY]), how)
        for i in range(0, len(handles), ALPHA_PER_QUERY)
    ]


def scan_feeds(session: Session, http: Http, key: str) -> tuple[int, list[str]]:
    """Run every feed search. Returns (new posts, failed searches); raises XquikError when every
    search failed, so the caller can skip the per-project searches too."""
    projects = list(session.scalars(select(Project)).all())
    # stored cut to 128 chars, so the "newer than" lookup must use the same cut key
    queries = [(q, f"feed:{q}"[:128]) for q in FEED_QUERIES]
    queries += _from_queries(alpha_accounts(session, datetime.now(UTC)), "feed:alpha-accounts")
    searches = [(q, newest_id(session, how=how)) for q, how in queries]
    # end the read transaction before waiting minutes on Xquik: Neon kills idle transactions
    session.commit()
    found, failed = search_many(http, key, searches)
    pending = {i: e for i, e in failed.items() if e.startswith(PENDING_PREFIX)}
    hard = {i: e for i, e in failed.items() if not e.startswith(PENDING_PREFIX)}
    if hard and not found and not pending:
        raise XquikError(f"every feed search failed, e.g. {next(iter(hard.values()))}")
    new = 0
    for i, tweets in found.items():
        how = queries[i][1]
        for t in tweets:
            new += store(session, [t], match_project(t.get("text") or "", projects), how)
    session.commit()
    # Xquik fails the odd search job; that's noted by the caller. Most of them failing is systemic.
    # Still-running jobs stay queued on Xquik and are harvested on the next run.
    if len(hard) > len(searches) * FEED_FAIL_SHARE:
        example = next(iter(hard.values()))
        raise XquikError(f"{len(hard)} of {len(searches)} feed searches failed, e.g. {example}")
    founders_new, founders_failed = founder_timelines(session, http, key)
    missed = [f"{queries[i][0][:60]}: {e}" for i, e in sorted(failed.items())]
    return new + founders_new, missed + founders_failed


def chatter(session: Session, project_id: int, now: datetime) -> dict[str, Any]:
    since = now - WINDOW
    posts = session.scalars(
        select(Post).where(Post.project_id == project_id, Post.posted_at >= since)
    ).all()

    def engagement(p: Post) -> int:
        return sum(x or 0 for x in (p.likes, p.reposts, p.replies, p.quotes))

    def is_new(p: Post) -> bool:
        created = p.author_created_at
        if created is None:
            return False
        created = created if created.tzinfo else created.replace(tzinfo=UTC)
        return now - created < NEW_ACCOUNT

    labelled = [p.sentiment for p in posts if p.sentiment]
    topics = [p.topic for p in posts if p.topic]
    signals = sorted((p for p in posts if p.signal), key=lambda p: p.posted_at, reverse=True)
    top = sorted(posts, key=engagement, reverse=True)[:5]
    return {
        "window_days": WINDOW.days,
        "posts": len(posts),
        "accounts": len({p.author_handle.lower() for p in posts}),
        # rounded so a run that only sees likes tick up doesn't add a history row
        "engagement": round_sig(sum(engagement(p) for p in posts), 2),
        "views": round_sig(sum(p.views or 0 for p in posts), 2),
        "from_new_accounts": sum(1 for p in posts if is_new(p)),
        "from_automated_accounts": sum(1 for p in posts if p.author_automated),
        "sentiment": {s: labelled.count(s) for s in ("positive", "negative", "neutral", "mixed")},
        "sentiment_labelled": len(labelled),
        "topics": {t: topics.count(t) for t in sorted(set(topics))},
        "signals": [
            {"url": p.url, "author": p.author_handle, "followers": p.author_followers,
             "topic": p.topic, "note": p.note or p.text[:200], "posted_at": p.posted_at.isoformat()}
            for p in signals[:10]
        ],
        "top_posts": [
            {"url": p.url, "author": p.author_handle, "followers": p.author_followers,
             "engagement": round_sig(engagement(p), 2), "text": p.text[:280]}
            for p in top
        ],
    }  # fmt: skip


class XCollector(Collector):
    name = NAME

    def __init__(self) -> None:
        self.profiles: dict[str, dict[str, Any]] = {}
        self.found: dict[int, list[dict[str, Any]]] = {}  # posts by project id
        self.failed: dict[int, str] = {}  # search error by project id
        self.people: dict[int, list[Person]] = {}  # team by project id

    def prepare(self, ctx: Context, projects: list[Project]) -> None:
        self.profiles, self.found, self.failed, self.people = {}, {}, {}, {}
        key = ctx.settings.xquik_api_key
        handles = sorted(
            {p.x_handle for p in projects if p.x_handle} | set(founder_handles(ctx.session))
        )
        if key:  # every project's search runs here, in parallel; collect() only stores
            self.people = {p.id: team(ctx.session, p.id) for p in projects}
            todo_with_since = [
                (p, newest_id(ctx.session, project_id=p.id, how="project"))
                for p in projects
                if project_query(p, self.people[p.id])
            ]
            # Oldest-checked projects go first so every project rotates through a busy queue.
            todo_with_since.sort(key=lambda item: int(item[1]) if item[1] else 0)
            todo = [p for p, _ in todo_with_since]
            searches = [
                (project_query(p, self.people[p.id]), since) for p, since in todo_with_since
            ]
            ctx.session.commit()  # no transaction held while jobs run (see scan_feeds)
            found, failed = search_many(ctx.http, key, searches)
            self.found = {todo[i].id: tweets for i, tweets in found.items()}
            self.failed = {
                todo[i].id: err for i, err in failed.items() if not err.startswith(PENDING_PREFIX)
            }
        if not key or not handles:
            return
        for i in range(0, len(handles), 100):
            batch = ",".join(handles[i : i + 100])
            for u in _get(ctx.http, key, f"/users/batch?usernames={quote(batch)}")["users"]:
                self.profiles[u["username"].lower()] = u

    def collect(self, ctx: Context, project: Project) -> None:
        key = ctx.settings.xquik_api_key
        if not key:
            raise Skip("no XQUIK_API_KEY configured")
        query = project_query(project, self.people.get(project.id, []))
        if not query:
            raise Skip("no handle, ticker, website or name to search for")
        user = self.profiles.get((project.x_handle or "").lower())
        if user:
            ctx.record(
                project, kind="check", category="social", key="social.x_profile",
                value={
                    "handle": user["username"],
                    "followers": round_sig(user.get("followers"), 3),
                    "following": user.get("following"),
                    "created_at": user.get("createdAt"),
                    "posts": round_sig(user.get("statusesCount"), 2),
                    "verified": user.get("isBlueVerified") or user.get("verified"),
                    "automated": user.get("isAutomated"),
                    "bio": user.get("description"),
                    "website": user.get("url"),
                },
                source_url=f"https://x.com/{user['username']}", collector=NAME,
            )  # fmt: skip
        self._record_founders(ctx, project)
        if project.id in self.failed:
            raise XquikError(f"search: {self.failed[project.id]}")
        people = self.people.get(project.id, [])
        # shortcut: a dropped loose match isn't stored, so the next search's since id doesn't
        # pass it and Xquik bills it again; store them unlinked if that cost shows up
        hits = [
            t for t in self.found.get(project.id, []) if names_project(t["text"], project, people)
        ]
        store(ctx.session, hits, project.id, "project")
        ctx.record(
            project, kind="claim", category="social", key="social.x_chatter",
            value=chatter(ctx.session, project.id, ctx.hour),
            source_url=f"https://x.com/search?q={quote(query)}&f=live", collector=NAME,
        )  # fmt: skip

    def _record_founders(self, ctx: Context, project: Project) -> None:
        """Each named team member's own X account: age, size, and the bio they wrote (a claim)."""
        people = ctx.session.scalars(
            select(Person)
            .join(ProjectPerson, ProjectPerson.person_id == Person.id)
            .where(ProjectPerson.project_id == project.id, Person.x_handle.is_not(None))
        ).all()
        for person in people:
            user = self.profiles.get((person.x_handle or "").lower())
            if not user:
                continue
            github = github_from_profile(user)
            if github and not person.github_username:
                person.github_username = (
                    github  # published by them; the founders collector reads it
                )
            ctx.record(
                project, kind="claim", category="team", key=f"team.x_account:{user['username']}",
                value={
                    "handle": user["username"],
                    "followers": round_sig(user.get("followers"), 2),
                    "created_at": user.get("createdAt"),
                    "posts": round_sig(user.get("statusesCount"), 2),
                    "bio": user.get("description"),
                    "website": user.get("url"),
                    "github": github,
                },
                source_url=f"https://x.com/{user['username']}", collector=NAME, person_id=person.id,
            )  # fmt: skip
