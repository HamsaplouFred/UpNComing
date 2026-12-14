"""Futarchy DAOs and proposals, from synthetic accounts laid out like MetaDAO's program source."""

import base64
import struct
from datetime import UTC, datetime

from sqlalchemy import select

from collectors.config import Settings
from collectors.evidence import record_evidence
from collectors.flags.run import compute
from collectors.models import Evidence, KnownAccount, Project, Proposal
from collectors.run import run
from collectors.seed import load_seeds
from collectors.sources import futarchy as f
from collectors.sources.solana import b58decode
from tests.conftest import SEEDS
from tests.fakes import FakeHttp, make_pda

RPC = "https://rpc.example"
DAO, VAULT, MULTISIG = make_pda("dao"), make_pda("vault"), make_pda("multisig")
OTHER_DAO = make_pda("other-dao")


def dao_bytes(base_mint: str, count: int, futarchy_state: bool = False) -> bytes:
    pool = (
        bytes([1]) + bytes(3 * f.POOL_SIZE) if futarchy_state else bytes([0]) + bytes(f.POOL_SIZE)
    )
    head = f.DAO_DISC + pool + bytes(16 + 128 + 8 + 32 + 1)
    keys = b58decode(MULTISIG) + b58decode(VAULT) + b58decode(base_mint) + bytes(32)
    return head + keys + struct.pack("<I", count) + bytes(200)


def proposal_bytes(number: int, state: int, dao: str, enqueued: int = 1_760_000_000) -> bytes:
    draft = bytes(8) if state == 0 else b""
    body = struct.pack("<I", number) + bytes(32) + struct.pack("<q", enqueued)
    return f.PROPOSAL_DISC + body + bytes([state]) + draft + bytes(64) + b58decode(dao) + bytes(300)


def http_with(accounts: dict[bytes, list[tuple[str, bytes]]]) -> FakeHttp:
    http = FakeHttp()

    def gpa(url, body):
        if body.get("method") != "getProgramAccounts":
            raise LookupError
        disc = b58decode(body["params"][1]["filters"][0]["memcmp"]["bytes"])
        rows = [
            {"pubkey": k, "account": {"data": [base64.b64encode(d).decode(), "base64"]}}
            for k, d in accounts.get(disc, [])
        ]
        return {"jsonrpc": "2.0", "id": 1, "result": rows}

    http.route(RPC, gpa)
    return http


def test_parsers_handle_both_pool_states_and_draft_proposals():
    mint = make_pda("mint")
    for futarchy_state in (False, True):
        d = f.parse_dao(dao_bytes(mint, 3, futarchy_state))
        assert d == {
            "squads_multisig": MULTISIG,
            "treasury_vault": VAULT,
            "base_mint": mint,
            "proposal_count": 3,
        }
    assert f.parse_proposal(proposal_bytes(7, 0, DAO))["dao"] == DAO  # Draft carries a u64
    p = f.parse_proposal(proposal_bytes(2, 2, DAO))
    assert (p["number"], p["state"], p["dao"]) == (2, "passed", DAO)


def test_draft_never_enqueued_has_no_date():
    assert f.parse_proposal(proposal_bytes(5, 0, DAO, enqueued=0))["enqueued_at"] is None


def test_collector_records_dao_treasury_and_proposals_and_none_found(session):
    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    session.commit()
    umbra = session.scalar(select(Project).where(Project.slug == "umbra"))
    p1, p2 = make_pda("p1"), make_pda("p2")
    http = http_with(
        {
            f.DAO_DISC: [(DAO, dao_bytes(umbra.mint_address, 2)), (OTHER_DAO, b"\x00" * 20)],
            f.PROPOSAL_DISC: [(p2, proposal_bytes(1, 3, DAO)), (p1, proposal_bytes(0, 2, DAO))],
        }
    )
    res = run(
        session, ["futarchy"], ["umbra", "avici"], http=http, settings=Settings(solana_rpc_url=RPC)
    )
    assert res["futarchy"]["umbra"].startswith("ok") and res["futarchy"]["avici"].startswith("ok")

    labels = {a.address: a.label for a in session.scalars(select(KnownAccount))}
    assert labels == {VAULT: "treasury", MULTISIG: "multisig"}
    props = session.scalars(select(Proposal).where(Proposal.project_id == umbra.id)).all()
    assert {(p.title, p.outcome) for p in props} >= {
        ("Proposal #0", "passed"),
        ("Proposal #1", "failed"),
    }
    assert all(p.source_url.startswith("https://explorer.solana.com/address/") for p in props)

    def dao_ev(slug):
        pid = session.scalar(select(Project.id).where(Project.slug == slug))
        return session.scalar(
            select(Evidence).where(
                Evidence.project_id == pid, Evidence.key == "treasury.futarchy_dao"
            )
        )

    assert dao_ev("umbra").value_json["proposals_found"] == 2
    assert dao_ev("umbra").source_url.endswith(DAO)
    assert dao_ev("avici").value_json == {"found": False, "program": f.PROGRAM}  # checked, none


def test_labelled_dao_treasury_lets_the_mint_flag_decide(session):
    """With the DAO's vault on file, a mint authority elsewhere is red; unlabelled is no longer
    'unknown because nothing to compare with'."""
    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    session.commit()
    umbra = session.scalar(select(Project).where(Project.slug == "umbra"))
    http = http_with({f.DAO_DISC: [(DAO, dao_bytes(umbra.mint_address, 0))]})
    run(session, ["futarchy"], ["umbra"], http=http, settings=Settings(solana_rpc_url=RPC))
    record_evidence(
        session,
        project_id=umbra.id,
        kind="check",
        category="token",
        key="token.mint",
        value={
            "exists": True,
            "mint_authority": {"address": make_pda("elsewhere"), "label": None, "is_pda": True},
            "freeze_authority": {"address": None, "label": None, "is_pda": None},
        },
        source_url="https://explorer.solana.com/address/x",
        fetched_at=datetime.now(UTC),
        collector="test",
    )
    session.commit()
    flags = {r.id: o for r, o in compute(session, ["umbra"])[0].flags}
    assert flags["mint_authority_unlabelled"].triggered is True


def test_no_rpc_is_skipped_not_none_found(session):
    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    session.commit()
    res = run(session, ["futarchy"], ["umbra"], http=FakeHttp(), settings=Settings())
    assert res["futarchy"]["umbra"].startswith("skipped")
