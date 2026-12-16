"""Put discovered tokens on the site by themselves once the evidence says they're a real project.

Discovery adds every token it finds as "discovered" (hidden). After the daily collectors run, a
discovered project becomes "active" (listed) when all of these hold:

  - it has a ticker, and no other listed or discovered project uses the same one (copycats and
    duplicate launches stay for an editor)
  - its website is its own (not google.com, an X profile...), answered when liveness checked it,
    and isn't a "coming soon" placeholder
  - found through X chatter rather than a launchpad (launchpad "independent"): it also has an X
    account, and a GitHub repo or a website with more than one page. Memecoins and copycats are
    most of what X leads turn up; launchpads have already screened theirs.

Anything that misses stays hidden for an editor. An editor's "removed" is never undone here.
"""

from __future__ import annotations

import logging
from urllib.parse import urlparse

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from collectors.flags.view import Item, latest_items
from collectors.logs import log
from collectors.models import Launchpad, Project

logger = logging.getLogger("collectors.promote")
# A "website" on one of these is someone else's site, not the project's (KHO listed google.com).
NOT_A_PROJECT_SITE = {
    "google.com", "x.com", "twitter.com", "t.me", "telegram.org", "discord.com", "discord.gg",
    "youtube.com", "facebook.com", "instagram.com", "linkedin.com", "tiktok.com", "medium.com",
    "linktr.ee", "github.com", "pump.fun", "dexscreener.com", "solscan.io", "star.fun",
    "metadao.fi", "futard.io", "backable.biz",
}  # fmt: skip


def own_site(url: str | None) -> bool:
    host = (urlparse(url or "").hostname or "").removeprefix("www.")
    return bool(host) and host not in NOT_A_PROJECT_SITE


def missing(
    launchpad: str, x_handle: str | None, items: dict[str, Item], website: str | None = None
) -> list[str]:
    """What keeps a discovered project off the site; empty means list it."""
    out = []
    site = items.get("product.site:website")
    if website and not own_site(website):
        out.append(f"website is not the project's own ({website})")
    elif site is None or not site.value.get("up"):
        out.append("website not reachable")
    elif site.value.get("placeholder"):
        out.append("website is a placeholder")
    if launchpad == "independent":
        if not x_handle:
            out.append("no X account")
        pages = items.get("product.site_pages")
        n_pages = len(pages.value.get("pages") or []) if pages else 0
        repo = any(k.startswith("code.repo:") and i.value.get("exists") for k, i in items.items())
        if not repo and n_pages < 2:
            out.append("no GitHub repo and a one-page website")
    return out


def promote(session: Session) -> list[str]:
    """List every discovered project that passes. Returns the slugs listed."""
    rows = session.execute(
        select(Project, Launchpad.slug)
        .join(Launchpad)
        .where(Project.status == "discovered")
        .order_by(Project.slug)
    ).all()
    tickers = dict(
        session.execute(
            select(func.upper(Project.ticker), func.count())
            .where(Project.status.in_(("active", "discovered")), Project.ticker.is_not(None))
            .group_by(func.upper(Project.ticker))
        ).all()
    )
    listed = []
    for project, launchpad in rows:
        why = missing(
            launchpad, project.x_handle, latest_items(session, project.id), project.website_url
        )
        if not project.ticker:
            why.append("no ticker")
        elif tickers.get(project.ticker.upper(), 0) > 1:
            why.append(f"ticker {project.ticker} is shared with another project")
        if why:
            log(logger, "kept hidden", project=project.slug, why=why)
            continue
        project.status = "active"
        listed.append(project.slug)
        log(logger, "listed", project=project.slug, launchpad=launchpad)
    session.commit()
    return listed
