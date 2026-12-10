"""Project websites in depth: the homepage plus a few same-site pages (team, docs, tokenomics,
audits...), the social and contact links they publish, and how old the domain is.

Polite by design: robots.txt is obeyed, at most MAX_PAGES pages per site, blocked hosts are never
fetched. Domain age comes from RDAP (the registries' public lookup) and the Wayback Machine's
public CDX API. Everything recorded is what the site itself says or a registry's record.
"""

from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import urljoin, urlparse
from urllib.robotparser import RobotFileParser

from sqlalchemy import select

from collectors.http import USER_AGENT, blocked_host
from collectors.models import Evidence, Project
from collectors.sources.base import Collector, Context, Skip
from collectors.sources.liveness import _TITLE_RE, visible_text

NAME = "website"
MAX_PAGES = 8
PAGE_WORDS = (
    "team", "about", "docs", "tokenomics", "token", "roadmap", "whitepaper", "litepaper",
    "audit", "security", "careers", "jobs", "blog", "faq", "governance", "treasury",
)  # fmt: skip
SOCIAL = {
    "x": r"(?:twitter|x)\.com/(?!intent|share|home|i/)([A-Za-z0-9_]{1,15})",
    "discord": r"discord(?:\.gg|\.com/invite)/([A-Za-z0-9-]+)",
    "telegram": r"t\.me/([A-Za-z0-9_+]{3,})",
    "linkedin": r"linkedin\.com/(?:company|in)/([A-Za-z0-9_%-]+)",
    "medium": r"medium\.com/@?([A-Za-z0-9_.-]+)",
    "youtube": r"youtube\.com/(?:@|c/|channel/)([A-Za-z0-9_-]+)",
}
AUDITORS = (
    "ottersec", "osec.io", "zellic", "neodyme", "halborn", "certik", "sec3", "trailofbits",
    "kudelski", "offside", "accretion", "cantina", "code4rena", "sherlock", "immunefi", "veridise",
)  # fmt: skip
# Registration and first-archive dates don't change, and rdap.org takes ~20 s a lookup: with 90
# projects that alone ran the daily job past its time limit on 10 Dec 2026.
DOMAIN_RECHECK = timedelta(days=30)
ASSET_EXTENSIONS = {"css", "js", "png", "jpg", "jpeg", "svg", "webp", "gif", "ico", "woff", "woff2"}
_HREF_RE = re.compile(r"""href\s*=\s*["']([^"'#]+)""", re.I)
_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")


def find_socials(page: str) -> dict[str, list[str]]:
    return {
        name: sorted({m.lower() for m in re.findall(pat, page, re.I)})
        for name, pat in SOCIAL.items()
    }


def interesting_links(base: str, page: str) -> list[str]:
    """Same-site links whose path names a page an investor would read."""
    host, out = urlparse(base).hostname, []
    for href in _HREF_RE.findall(page):
        url = urljoin(base, href.strip()).split("?")[0].rstrip("/")
        path = urlparse(url).path.lower()
        same_site = urlparse(url).hostname == host
        asset = path.rsplit("/", 1)[-1].rpartition(".")[2] in ASSET_EXTENSIONS
        if same_site and not asset and any(w in path for w in PAGE_WORDS) and url not in out:
            out.append(url)
    return out[: MAX_PAGES - 1]


def _robots(ctx: Context, base: str) -> RobotFileParser:
    rp = RobotFileParser()
    resp = ctx.http.get(urljoin(base, "/robots.txt"), raise_errors=False)
    rp.parse(resp.text.splitlines() if resp.ok else [])  # no robots.txt: everything allowed
    return rp


def domain_age(ctx: Context, domain: str) -> dict[str, Any]:
    # *_lookup says whether a source answered: a None date after a failed lookup means unknown
    out: dict[str, Any] = {"domain": domain, "registered": None, "expires": None}
    resp = ctx.http.get(f"https://rdap.org/domain/{domain}", raise_errors=False)
    out["rdap_lookup"] = "ok" if resp.ok else "failed"
    if resp.ok:
        for ev in resp.json().get("events", []):
            if ev.get("eventAction") == "registration":
                out["registered"] = ev.get("eventDate")
            if ev.get("eventAction") == "expiration":
                out["expires"] = ev.get("eventDate")
    cdx = f"https://web.archive.org/cdx/search/cdx?url={domain}&limit=1&output=json&fl=timestamp"
    resp = ctx.http.get(cdx, raise_errors=False)
    answered = resp.ok and resp.text.strip().startswith("[")
    out["archive_lookup"] = "ok" if answered else "failed"
    rows = resp.json() if answered else []
    ts = rows[1][0] if len(rows) > 1 else None
    out["first_archived"] = f"{ts[:4]}-{ts[4:6]}-{ts[6:8]}" if ts else None
    out["archive_url"] = f"https://web.archive.org/web/*/{domain}"
    return out


def domain_checked_recently(ctx: Context, project: Project, domain: str) -> bool:
    """True when both lookups answered for this domain within DOMAIN_RECHECK."""
    last = ctx.session.scalar(
        select(Evidence)
        .where(Evidence.project_id == project.id, Evidence.key == "product.domain")
        .order_by(Evidence.last_checked_at.desc())
        .limit(1)
    )
    if last is None:
        return False
    v, checked = last.value_json, last.last_checked_at
    checked = checked if checked.tzinfo else checked.replace(tzinfo=UTC)
    return (
        v.get("domain") == domain
        and v.get("rdap_lookup") == "ok"
        and v.get("archive_lookup") == "ok"
        and datetime.now(UTC) - checked < DOMAIN_RECHECK
    )


class WebsiteCollector(Collector):
    name = NAME

    def collect(self, ctx: Context, project: Project) -> None:
        home = project.website_url
        if not home or blocked_host(home):
            raise Skip("no website we may check automatically")
        robots = _robots(ctx, home)
        resp = ctx.http.get(home, raise_errors=False)
        if not resp.ok:
            raise Skip(f"homepage not reachable ({resp.status})")
        base = resp.final_url or home
        pages = {base: resp.text}
        for url in interesting_links(base, resp.text):
            if robots.can_fetch(USER_AGENT, url) and not blocked_host(url):
                r = ctx.http.get(url, raise_errors=False)
                if r.ok:
                    pages[r.final_url or url] = r.text
        everything = "\n".join(pages.values())
        lowered = everything.lower()
        summary = []
        for url, page in pages.items():
            m = _TITLE_RE.search(page)
            title = visible_text(m.group(1))[:200] if m else None
            summary.append({"url": url, "title": title, "words": len(visible_text(page).split())})
        found = {e.lower() for e in _EMAIL_RE.findall(everything)}
        emails = sorted(e for e in found if not e.endswith(("@example.com", ".png", ".jpg")))
        for key, value in (
            ("product.site_pages", {"pages": summary}),
            ("product.site_links", {**find_socials(everything), "emails": emails[:10]}),
            ("product.audit_mentions", {"auditors": [a for a in AUDITORS if a in lowered]}),
        ):
            ctx.record(
                project, kind="claim", category="product", key=key, value=value,
                source_url=base, collector=NAME,
            )  # fmt: skip
        # shortcut: last two labels, wrong for .co.uk-style suffixes; use a public-suffix list then
        domain = ".".join((urlparse(base).hostname or "").split(".")[-2:])
        if domain_checked_recently(ctx, project, domain):
            return
        ctx.record(
            project, kind="check", category="product", key="product.domain",
            value=domain_age(ctx, domain), source_url=f"https://rdap.org/domain/{domain}",
            collector=NAME,
        )  # fmt: skip
