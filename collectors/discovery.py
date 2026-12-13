"""Find new Solana startup tokens without touching metadao.fi or star.fun (their terms forbid bots).

  MetaDAO  every pool GeckoTerminal lists on its "metadao" exchange (public API, 30 calls/min)
  Star     tokens created by Star's launcher account, read onchain: Star raises run on Meteora's
           launch program and every one checked so far was created by STAR_LAUNCHER
  Others   Solana tokens launched anywhere else: each X lead (a project people keep posting about,
           collectors/leads.py) is looked up on DexScreener's search and kept only on an exact
           ticker or name match with a real pool and a published website or X account

Only tradeable tokens are added: every new mint must have a Solana pool holding liquidity on
DexScreener. A token still raising (no pool yet) is skipped and looked at again next run.

A new token becomes a project with status "discovered": every collector gathers evidence on it, but
the site lists only "active" projects. The daily job lists the ones whose evidence passes
collectors/promote.py; the rest wait for an editor.
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import time
from dataclasses import dataclass
from typing import Any
from urllib.parse import quote

from sqlalchemy import select
from sqlalchemy.orm import Session

from collectors.config import Settings, get_settings
from collectors.evidence import record_evidence
from collectors.http import Http, HttpClient, blocked_host
from collectors.launchpads.star import PROJECT_URL as STAR_PROJECT_URL
from collectors.launchpads.star import star_slug
from collectors.logs import log
from collectors.models import Launchpad, Lead, Project
from collectors.seed import ensure_launchpads
from collectors.sources.market import BATCH as MARKET_BATCH
from collectors.sources.market import URL as MARKET_URL
from collectors.sources.market import pairs_by_mint
from collectors.sources.onchain import minted_in
from collectors.sources.solana import _B58, Rpc, b58decode, is_on_curve, rpc_url

logger = logging.getLogger("collectors.discovery")

GECKO_POOLS = "https://api.geckoterminal.com/api/v2/networks/solana/dexes/metadao/pools?page={page}"
GECKO_PAGES = 10  # GeckoTerminal serves at most 10 pages of 20
GECKO_GAP_S = 2.1  # stay under 30 calls a minute
STAR_LAUNCHER = "HxQpLWAg7QZWK1ihHxJ5wX1vUfDb1nUPrsWFeQvR6TAm"  # creator of every Star token seen
STAR_RECENT = 100  # launcher transactions read per run (each is one RPC call)
PUBLIC_RPC = "https://api.mainnet-beta.solana.com"
METADATA_PROGRAM = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s"
DEX_SEARCH = "https://api.dexscreener.com/latest/dex/search?q={q}"  # 300 calls/min, public
LEADS_PER_RUN = 30  # strongest X leads looked up per run
LEAD_MIN_LIQUIDITY_USD = 10_000  # below this a ticker match is too likely a copycat or dead pool


@dataclass(frozen=True)
class Found:
    launchpad: str
    mint: str
    source_url: str
    how: str


def b58encode(raw: bytes) -> str:
    n, out = int.from_bytes(raw, "big"), ""
    while n:
        n, r = divmod(n, 58)
        out = _B58[r] + out
    return "1" * (len(raw) - len(raw.lstrip(b"\x00"))) + out


def metadata_address(mint: str) -> str:
    """Metaplex metadata PDA for a mint (find_program_address)."""
    program = b58decode(METADATA_PROGRAM)
    seeds = b"metadata" + program + b58decode(mint)
    for bump in range(255, -1, -1):
        h = hashlib.sha256(seeds + bytes([bump]) + program + b"ProgramDerivedAddress").digest()
        if not is_on_curve(b58encode(h)):
            return b58encode(h)
    raise ValueError(f"no metadata address for {mint}")


def parse_metadata(data: bytes) -> dict[str, str]:
    """name, symbol, uri from a Metaplex metadata account (key, update authority, mint, strings)."""
    out, pos = {}, 1 + 32 + 32
    for field in ("name", "symbol", "uri"):
        n = int.from_bytes(data[pos : pos + 4], "little")
        out[field] = data[pos + 4 : pos + 4 + n].decode("utf-8", "replace").strip("\x00 ")
        pos += 4 + n
    return out


def metadao_mints(http: Http) -> list[Found]:
    out: list[Found] = []
    for page in range(1, GECKO_PAGES + 1):
        url = GECKO_POOLS.format(page=page)
        pools = http.get(url).json().get("data") or []
        for p in pools:
            token = ((p.get("relationships") or {}).get("base_token") or {}).get("data") or {}
            mint = (token.get("id") or "").removeprefix("solana_")
            pool = (p.get("attributes") or {}).get("address")
            if mint:
                pool_url = f"https://www.geckoterminal.com/solana/pools/{pool}"
                out.append(Found("metadao", mint, pool_url, "pool on MetaDAO's exchange"))
        if len(pools) < 20:
            break
        time.sleep(GECKO_GAP_S)
    return out


def star_mints(rpc: Rpc) -> list[Found]:
    out: list[Found] = []
    sigs = rpc.call("getSignaturesForAddress", [STAR_LAUNCHER, {"limit": STAR_RECENT}])
    for s in sigs:
        if s.get("err"):
            continue
        tx = rpc.call(
            "getTransaction",
            [s["signature"], {"encoding": "jsonParsed", "maxSupportedTransactionVersion": 1}],
        )
        for mint in minted_in(tx or {}):
            url = f"https://explorer.solana.com/tx/{s['signature']}"
            out.append(Found("star", mint, url, "created by Star's launcher account"))
    return out


def _lead_match(p: dict[str, Any], ticker: str | None, label: str) -> bool:
    base, info = p.get("baseToken") or {}, p.get("info") or {}
    same = (
        (base.get("symbol") or "").upper() == ticker
        if ticker
        else (base.get("name") or "").lower() == label.lower()
    )
    return (
        same
        and p.get("chainId") == "solana"
        and p.get("dexId") != "metadao"  # the MetaDAO source finds these
        and ((p.get("liquidity") or {}).get("usd") or 0) >= LEAD_MIN_LIQUIDITY_USD
        and bool(info.get("websites") or info.get("socials"))
    )


def lead_mints(session: Session, http: Http) -> list[Found]:
    """Solana tokens for the X leads, matched on DexScreener. A ticker can be shared by copycats, so
    the match is a guess an editor confirms before the project goes public (status "discovered")."""
    leads = session.scalars(
        select(Lead).order_by(Lead.signals.desc(), Lead.accounts.desc()).limit(LEADS_PER_RUN)
    ).all()
    rows = [(lead.tickers, lead.label, lead.accounts) for lead in leads]
    session.commit()  # no transaction left open during the DexScreener calls below
    out: list[Found] = []
    for tickers, label, accounts in rows:
        ticker = tickers[0].upper() if tickers else None
        query = ticker or label
        pairs = http.get(DEX_SEARCH.format(q=quote(query))).json().get("pairs") or []

        hits = sorted(
            (p for p in pairs if _lead_match(p, ticker, label)),
            key=lambda p: (p.get("liquidity") or {}).get("usd") or 0,
        )
        if hits:
            best = hits[-1]
            how = f"named by {accounts} X accounts as {query}; matched on DexScreener by " + (
                "ticker" if ticker else "name"
            )
            out.append(Found("independent", best["baseToken"]["address"], best["url"], how))
    return out


def tradeable(http: Http, mints: list[str]) -> set[str]:
    """The mints with at least one Solana pool holding liquidity on DexScreener."""
    out: set[str] = set()
    for i in range(0, len(mints), MARKET_BATCH):
        chunk = mints[i : i + MARKET_BATCH]
        pairs = pairs_by_mint(http.get(MARKET_URL.format(mints=",".join(chunk))).json())
        out |= {
            m
            for m, ps in pairs.items()
            if any(((p.get("liquidity") or {}).get("usd") or 0) > 0 for p in ps)
        }
    return out


def token_details(http: Http, rpc: Rpc, mint: str) -> dict[str, Any]:
    """Name, ticker and the links the token's own metadata file lists. Missing stays None."""
    acct = rpc.call("getAccountInfo", [metadata_address(mint), {"encoding": "base64"}])["value"]
    if not acct:
        return {}
    meta: dict[str, Any] = parse_metadata(base64.b64decode(acct["data"][0]))
    uri = meta.get("uri") or ""
    if uri.startswith("https://") and not blocked_host(uri):
        resp = http.get(uri, raise_errors=False)
        try:
            j = resp.json() if resp.ok else {}
        except json.JSONDecodeError:
            j = {}
        ext = j.get("extensions") if isinstance(j.get("extensions"), dict) else {}
        meta["description"] = j.get("description")
        meta["website"] = j.get("website") or j.get("external_url") or ext.get("website")
        meta["twitter"] = j.get("twitter") or ext.get("twitter")
    return meta


def _x_handle(url: str | None) -> str | None:
    if not url:
        return None
    handle = url.rstrip("/").rsplit("/", 1)[-1].lstrip("@").split("?")[0]
    return handle[:64] or None


def add_project(session: Session, f: Found, meta: dict[str, Any]) -> Project:
    ticker = (meta.get("symbol") or "").upper()[:32] or None
    slug = star_slug(ticker or "new", f.mint)
    project = Project(
        slug=slug,
        name=(meta.get("name") or ticker or f.mint[:8])[:256],
        ticker=ticker,
        launchpad_id=session.scalar(select(Launchpad.id).where(Launchpad.slug == f.launchpad)),
        launchpad_url=STAR_PROJECT_URL.format(slug=slug) if f.launchpad == "star" else None,
        mint_address=f.mint,
        website_url=meta.get("website") if (meta.get("website") or "").startswith("http") else None,
        x_handle=_x_handle(meta.get("twitter")),
        description=meta.get("description"),
        status="discovered",
    )
    session.add(project)
    session.flush()
    record_evidence(
        session,
        project_id=project.id,
        kind="check",
        category="token",
        key="token.discovered",
        value={"launchpad": f.launchpad, "mint": f.mint, "how": f.how, "metadata": meta},
        source_url=f.source_url,
        fetched_at=project.created_at,
        collector="discovery",
    )
    return project


def discover(
    session: Session, http: Http | None = None, settings: Settings | None = None
) -> tuple[list[str], list[str]]:
    """Add every launchpad token not yet in the database. Returns (new slugs, failed sources). One
    failing source or token never stops the others; a token that fails is logged and retried next
    run."""
    http = http or HttpClient()
    rpc = Rpc(http, rpc_url(settings or get_settings()) or PUBLIC_RPC)
    ensure_launchpads(session)  # the independent launchpad may not be seeded yet
    known = set(session.scalars(select(Project.mint_address)).all())
    session.commit()  # Neon ends transactions left idle, so none stays open during network calls
    new: list[str] = []
    errors: list[str] = []
    sources = {
        "metadao": lambda: metadao_mints(http),
        "star": lambda: star_mints(rpc),
        "independent": lambda: lead_mints(session, http),
    }
    found: list[Found] = []
    for name, source in sources.items():
        try:
            found += [f for f in source() if f.mint not in known]
        except Exception as exc:
            errors.append(f"{name}: {type(exc).__name__}: {exc}"[:300])
    try:
        pooled = tradeable(http, sorted({f.mint for f in found}))
    except Exception as exc:
        errors.append(f"pool check: {type(exc).__name__}: {exc}"[:300])
        pooled = set()  # nothing added without a pool check; all retried next run
    for f in found:
        if f.mint in known:
            continue
        if f.mint not in pooled:
            log(logger, "skipped, no pool", launchpad=f.launchpad, mint=f.mint)
            continue
        known.add(f.mint)
        try:
            meta = token_details(http, rpc, f.mint)  # network first, outside any transaction
            with session.begin_nested():
                new.append(add_project(session, f, meta).slug)
            session.commit()
        except Exception as exc:
            known.discard(f.mint)
            logger.error(
                "discovery failed for a token",
                extra={"fields": {"mint": f.mint, "error": f"{type(exc).__name__}: {exc}"}},
            )
            continue
        log(logger, "discovered", launchpad=f.launchpad, mint=f.mint, project=new[-1])
    for e in errors:
        logger.error("discovery source failed", extra={"fields": {"error": e}})
    return new, errors
