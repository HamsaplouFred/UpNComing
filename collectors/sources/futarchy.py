"""2h. Futarchy, read onchain: each token's DAO account, its treasury, and its proposals.

Reads public chain data from MetaDAO's futarchy program over JSON-RPC (`getProgramAccounts` works
on the public mainnet RPC as well as Helius). metadao.fi is never fetched (its terms forbid it).
Account layouts come from MetaDAO's published program source, github.com/metaDAOproject/programs,
`programs/futarchy/src/state/{dao,proposal,futarchy_amm}.rs` (checked 6 Dec 2026).

- A DAO is matched to a project when its `base_mint` is the project's mint.
- The DAO's Squads vault is labelled `treasury` and its Squads multisig `multisig` in
  `known_accounts`, sourced to the DAO account, so onchain checks can label the mint authority.
- Proposals are recorded by number and onchain state. Titles live offchain, so none are shown.
- No DAO for a mint is recorded too: "checked, none found" is different from "not checked".
"""

from __future__ import annotations

import base64
import struct
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select

from collectors.models import KnownAccount, Project, Proposal
from collectors.sources.base import Collector, Context, Skip
from collectors.sources.solana import Rpc, b58encode, explorer_url, rpc_url

NAME = "futarchy"
# shortcut: reads the current futarchy program only; DAOs still on the older autocrat programs
# (v0.3-v0.5) are reported as "no DAO found". Add those programs' layouts if a project needs them.
PROGRAM = "FUTARELBfJfQ8RDGhg1wdhddq1odMAJUePHFuBYfUxKq"
DAO_DISC = bytes.fromhex("a3092f1f3455c531")  # sha256("account:Dao")[:8]
PROPOSAL_DISC = bytes.fromhex("1a5ebdbb74883521")  # sha256("account:Proposal")[:8]
POOL_SIZE = 132  # TwapOracle (100) + 4 u64 reserves/fees
STATES = ("draft", "pending", "passed", "failed", "removed")


def _key(d: bytes, o: int) -> str:
    return b58encode(d[o : o + 32])


def parse_dao(d: bytes) -> dict[str, Any]:
    o = 8
    o += 1 + (POOL_SIZE if d[o] == 0 else 3 * POOL_SIZE)  # PoolState: Spot | Futarchy
    o += 16 + 4 * 32  # total_liquidity, amm base/quote mints and vaults
    o += 8 + 32 + 1  # nonce, dao_creator, pda_bump
    return {
        "squads_multisig": _key(d, o),
        "treasury_vault": _key(d, o + 32),
        "base_mint": _key(d, o + 64),
        "proposal_count": struct.unpack_from("<I", d, o + 128)[0],
    }


def parse_proposal(d: bytes) -> dict[str, Any]:
    number = struct.unpack_from("<I", d, 8)[0]
    enqueued = struct.unpack_from("<q", d, 44)[0]
    state = d[52]
    o = 53 + (8 if state == 0 else 0) + 64  # Draft carries amount_staked; base/quote vaults
    return {
        "number": number,
        "state": STATES[state],
        # A draft not yet queued stores 0, which would read as 1 Jan 1970.
        "enqueued_at": (
            datetime.fromtimestamp(enqueued, UTC).date().isoformat() if enqueued > 0 else None
        ),
        "dao": _key(d, o),
    }


def program_accounts(rpc: Rpc, disc: bytes) -> list[tuple[str, bytes]]:
    only = {"memcmp": {"offset": 0, "bytes": b58encode(disc)}}
    params = {"encoding": "base64", "filters": [only]}
    rows = rpc.call("getProgramAccounts", [PROGRAM, params])
    return [(r["pubkey"], base64.b64decode(r["account"]["data"][0])) for r in rows]


def _parsed(rows: list[tuple[str, bytes]], parse) -> dict[str, dict[str, Any]]:
    out = {}
    for pubkey, data in rows:
        try:
            out[pubkey] = parse(data)
        except (IndexError, struct.error, ValueError):  # an older layout; not ours to guess
            continue
    return out


class FutarchyCollector(Collector):
    name = NAME

    def __init__(self) -> None:
        self.daos: dict[str, tuple[str, dict[str, Any]]] | None = None  # base_mint -> (dao, info)
        self.proposals: dict[str, list[tuple[str, dict[str, Any]]]] = {}

    def prepare(self, ctx: Context, projects: list[Project]) -> None:
        self.daos, self.proposals = None, {}
        url = rpc_url(ctx.settings)
        if not url:
            return
        rpc = Rpc(ctx.http, url)
        daos = _parsed(program_accounts(rpc, DAO_DISC), parse_dao)
        self.daos = {info["base_mint"]: (addr, info) for addr, info in daos.items()}
        props = _parsed(program_accounts(rpc, PROPOSAL_DISC), parse_proposal)
        for addr, p in sorted(props.items(), key=lambda kv: kv[1]["number"]):
            self.proposals.setdefault(p["dao"], []).append((addr, p))

    def collect(self, ctx: Context, project: Project) -> None:
        if not project.mint_address:
            raise Skip("no mint address")
        if self.daos is None:
            raise Skip("no HELIUS_API_KEY or SOLANA_RPC_URL configured")
        found = self.daos.get(project.mint_address)
        if found is None:
            ctx.record(
                project,
                kind="check",
                category="treasury",
                key="treasury.futarchy_dao",
                value={"found": False, "program": PROGRAM},
                source_url=explorer_url(PROGRAM),
                collector=NAME,
            )
            return
        dao, info = found
        source = explorer_url(dao)
        self._label(ctx, project, info["treasury_vault"], "treasury", source)
        self._label(ctx, project, info["squads_multisig"], "multisig", source)
        props = self.proposals.get(dao, [])
        counts = {s: sum(1 for _, p in props if p["state"] == s) for s in STATES}
        ctx.record(
            project,
            kind="check",
            category="treasury",
            key="treasury.futarchy_dao",
            value={"found": True, "dao": dao, **info, "proposals_found": len(props), **counts},
            source_url=source,
            collector=NAME,
        )
        for addr, p in props:
            self._proposal(ctx, project, addr, p)

    def _label(self, ctx: Context, project: Project, address: str, label: str, url: str) -> None:
        if ctx.session.get(KnownAccount, address) is None:  # never overwrite an editor's label
            ctx.session.add(
                KnownAccount(address=address, label=label, project_id=project.id, source_url=url)
            )

    def _proposal(self, ctx: Context, project: Project, addr: str, p: dict[str, Any]) -> None:
        url = explorer_url(addr)
        title = f"Proposal #{p['number']}"
        row = ctx.session.scalar(
            select(Proposal).where(Proposal.project_id == project.id, Proposal.external_id == addr)
        ) or Proposal(project_id=project.id, external_id=addr)
        row.title, row.outcome, row.source_url = title, p["state"], url
        ctx.session.add(row)
        ctx.record(
            project,
            kind="check",
            category="treasury",
            key=f"treasury.proposal:{addr}",
            value={
                "title": title,
                "outcome": p["state"],
                "decided_at": None,
                "enqueued_at": p["enqueued_at"],
                "effect": None,
                "description": None,
                "source_url": url,
            },
            source_url=url,
            collector=NAME,
        )
