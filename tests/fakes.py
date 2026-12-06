"""Offline HTTP for tests: serves recorded fixtures (tests/fixtures/http/**) and synthetic
responses, and fails loudly on any request it doesn't know about."""

from __future__ import annotations

import hashlib
import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

from collectors.http import HttpError, Response
from collectors.sources.mentions import FEEDS
from collectors.sources.solana import b58encode

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "http"


def _key(method: str, url: str, body: Any = None) -> str:
    return f"{method} {url} {json.dumps(body, sort_keys=True) if body is not None else ''}"


def load_fixture(group: str, name: str) -> dict[str, Any]:
    return json.loads((FIXTURES / group / f"{name}.json").read_text())


def fixture_json(group: str, name: str) -> Any:
    return json.loads(load_fixture(group, name)["response"]["text"])


def _events_only(url: str, body: Any) -> Any:
    if "/events/public" not in url:
        raise LookupError(url)  # not this route: try the next one
    return []


class FakeHttp:
    def __init__(self, *, unknown_get_status: int | None = None):
        self.responses: dict[str, Response] = {}
        self.routes: list[tuple[str, Callable[[str, Any], Any]]] = []
        self.calls: list[str] = []
        self.unknown_get_status = unknown_get_status
        # web-mention searches find nothing unless a test routes them
        for feed in FEEDS:  # news feeds are empty unless a test serves one
            self.add_get(feed, 200, "<rss><channel></channel></rss>")
        self.route("https://hn.algolia.com/", lambda url, body: {"hits": []})
        # discovery finds nothing new unless a test routes it
        self.route("https://api.geckoterminal.com/", lambda url, body: {"data": []})
        self.route("https://api.mainnet-beta.solana.com", lambda url, body: {"result": []})
        # domain age lookups know nothing unless a test routes them
        self.route("https://rdap.org/", lambda url, body: {})
        self.route("https://web.archive.org/cdx/", lambda url, body: [])
        # founder lookups find nobody, and nobody has public GitHub events, unless a test routes it
        self.route("https://api.github.com/search/users", lambda url, body: {"items": []})
        self.route("https://api.github.com/users/", _events_only)
        for path in FIXTURES.glob("*/*.json"):
            data = json.loads(path.read_text())
            req, resp = data["request"], data["response"]
            self.responses[_key(req["method"], req["url"], req.get("body"))] = Response(
                url=req["url"], **resp
            )

    def add_get(self, url: str, status: int, payload: Any, headers: dict | None = None) -> None:
        text = payload if isinstance(payload, str) else json.dumps(payload)
        self.responses[_key("GET", url)] = Response(
            url=url, status=status, text=text, headers=headers or {}, final_url=url
        )

    def add_rpc(self, url: str, method: str, params: Any, result: Any) -> None:
        body = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
        self.responses[_key("POST", url, body)] = Response(
            url=url, status=200, text=json.dumps({"jsonrpc": "2.0", "id": 1, "result": result})
        )

    def route(self, prefix: str, handler: Callable[[str, Any], Any]) -> None:
        """handler(url, body) -> JSON payload, for URLs starting with prefix. Later routes win."""
        self.routes.insert(0, (prefix, handler))

    def _lookup(self, method: str, url: str, body: Any = None) -> Response | None:
        self.calls.append(f"{method} {url}")
        hit = self.responses.get(_key(method, url, body))
        if hit is not None:
            return hit
        for prefix, handler in self.routes:
            if url.startswith(prefix):
                try:
                    payload = handler(url, body)
                except LookupError:
                    continue
                return Response(url=url, status=200, text=json.dumps(payload), final_url=url)
        return None

    def get(
        self,
        url: str,
        headers: dict | None = None,
        *,
        raise_errors: bool = True,
        cache: bool = True,
    ) -> Response:
        resp = self._lookup("GET", url)
        if resp is None:
            if self.unknown_get_status is None:
                raise AssertionError(f"unexpected GET {url}")
            resp = Response(url=url, status=self.unknown_get_status, text="")
        if raise_errors and not resp.ok:
            raise HttpError(resp)
        return resp

    def post_json(
        self, url: str, body: Any, headers: dict | None = None, *, cache: bool = True
    ) -> Any:
        resp = self._lookup("POST", url, body)
        if resp is None:
            raise AssertionError(f"unexpected POST {url} {body.get('method')}")
        if not resp.ok:
            raise HttpError(resp)
        return resp.json()


# --- helpers for synthetic Solana data ---


def make_pda(seed: str, program: bytes = b"\x07" * 32) -> str:
    """A real off-curve address, derived the way Solana derives PDAs."""
    from collectors.sources.solana import is_on_curve

    for bump in range(255, -1, -1):
        h = hashlib.sha256(
            seed.encode() + bytes([bump]) + program + b"ProgramDerivedAddress"
        ).digest()
        addr = b58encode(h)
        if not is_on_curve(addr):
            return addr
    raise RuntimeError("no PDA found")
