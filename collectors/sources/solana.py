"""Minimal Solana JSON-RPC helpers (Helius in production; any RPC URL works for standard methods).

Helius-only methods (DAS `getTokenAccounts`, `getTransactionsForAddress`) are only called when the
RPC URL is a Helius one.
"""

from __future__ import annotations

from typing import Any

from collectors.config import Settings
from collectors.http import Http

TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
SYSTEM_PROGRAM = "11111111111111111111111111111111"
USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
USDT_MINT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY9TQyERRnxHQGHU"
STABLECOINS = {USDC_MINT: "USDC", USDT_MINT: "USDT"}


class RpcError(Exception):
    pass


def rpc_url(settings: Settings) -> str | None:
    if settings.helius_api_key:
        return f"https://mainnet.helius-rpc.com/?api-key={settings.helius_api_key}"
    return settings.solana_rpc_url or None


def is_helius(url: str | None) -> bool:
    return bool(url and "helius-rpc.com" in url)


def explorer_url(address: str) -> str:
    return f"https://explorer.solana.com/address/{address}"


class Rpc:
    def __init__(self, http: Http, url: str):
        self.http = http
        self.url = url
        self.helius = is_helius(url)

    def call(self, method: str, params: Any) -> Any:
        body = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
        resp = self.http.post_json(self.url, body)
        if "error" in resp:
            raise RpcError(f"{method}: {resp['error']}")
        return resp["result"]

    def account_info(self, address: str) -> dict[str, Any] | None:
        return self.call("getAccountInfo", [address, {"encoding": "jsonParsed"}])["value"]

    def multiple_accounts(self, addresses: list[str]) -> list[dict[str, Any] | None]:
        out: list[dict[str, Any] | None] = []
        for i in range(0, len(addresses), 100):
            batch = addresses[i : i + 100]
            out.extend(
                self.call("getMultipleAccounts", [batch, {"encoding": "jsonParsed"}])["value"]
            )
        return out

    def largest_accounts(self, mint: str) -> list[dict[str, Any]]:
        return self.call("getTokenLargestAccounts", [mint])["value"]


# --- ed25519 on-curve check: off-curve addresses are PDAs, i.e. controlled by a program ---

_P = 2**255 - 19
_D = (-121665 * pow(121666, _P - 2, _P)) % _P
_B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


def b58decode(s: str) -> bytes:
    n = 0
    for ch in s:
        n = n * 58 + _B58.index(ch)
    raw = n.to_bytes((n.bit_length() + 7) // 8, "big") if n else b""
    pad = len(s) - len(s.lstrip("1"))
    return b"\x00" * pad + raw


def b58encode(raw: bytes) -> str:
    n = int.from_bytes(raw, "big")
    out = ""
    while n:
        n, r = divmod(n, 58)
        out = _B58[r] + out
    return "1" * (len(raw) - len(raw.lstrip(b"\0"))) + out


def is_on_curve(address: str) -> bool:
    """True for normal wallet keys, False for program-derived addresses (PDAs)."""
    key = b58decode(address)
    if len(key) != 32:
        return False
    y = int.from_bytes(key, "little") & ((1 << 255) - 1)
    if y >= _P:
        return False
    y2 = y * y % _P
    u = (y2 - 1) % _P
    v = (_D * y2 + 1) % _P
    x2 = u * pow(v, _P - 2, _P) % _P
    if x2 == 0:
        return True
    return pow(x2, (_P - 1) // 2, _P) == 1  # Euler's criterion: x² has a square root
