"""Monid (api.monid.ai): one key for ~4,000 paid scraping endpoints (X, Reddit, LinkedIn, web).

Command line, for agents and editors doing research by hand:
  python -m collectors.monid discover "twitter search tweets" [--limit N]
  python -m collectors.monid inspect <provider> <endpoint>
  python -m collectors.monid run <provider> <endpoint> '<input json>'
  python -m collectors.monid balance
Every run is billed to the Monid wallet; `discover` shows each endpoint's price first.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from typing import Any

import httpx

from collectors.config import get_settings
from collectors.http import blocked_host

API = "https://api.monid.ai/v1"
POLL_S = 4
MAX_WAIT_S = 180


class MonidError(Exception):
    pass


def _headers() -> dict[str, str]:
    key = get_settings().monid_api_key
    if not key:
        raise MonidError("MONID_API_KEY is not set (.env)")
    return {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}


def _call(method: str, path: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
    resp = httpx.request(method, f"{API}{path}", headers=_headers(), json=body, timeout=60)
    data = resp.json() if resp.content else {}
    if resp.status_code >= 400:
        raise MonidError(f"{resp.status_code}: {data.get('message', resp.text[:200])}")
    return data


def discover(query: str, limit: int = 10) -> list[dict[str, Any]]:
    return _call("POST", "/discover", {"query": query, "limit": limit}).get("results", [])


def inspect(provider: str, endpoint: str) -> dict[str, Any]:
    return _call("POST", "/inspect", {"provider": provider, "endpoint": endpoint})


def refused_url(value: Any) -> str | None:
    """A no-automation host (collectors/http.py) anywhere in the input: terms forbid scraping."""
    for word in json.dumps(value).replace('"', " ").split():
        if word.startswith(("http://", "https://")) and blocked_host(word):
            return word
    return None


def run(provider: str, endpoint: str, input_: dict[str, Any]) -> dict[str, Any]:
    """Run an endpoint and wait for its result. Raises on Monid or provider errors."""
    if url := refused_url(input_):
        raise MonidError(f"refused: {url} forbids automated access")
    result = _call("POST", "/run", {"provider": provider, "endpoint": endpoint, "input": input_})
    deadline = time.monotonic() + MAX_WAIT_S
    while result.get("status") not in ("COMPLETED", "FAILED"):
        if time.monotonic() > deadline:
            raise MonidError(f"run {result.get('runId')} still running after {MAX_WAIT_S}s")
        time.sleep(POLL_S)
        result = _call("GET", f"/runs/{result['runId']}")
    provider_resp = result.get("providerResponse") or {}
    if result["status"] == "FAILED" or (provider_resp.get("httpStatus") or 200) >= 400:
        detail = provider_resp.get("error") or result
        raise MonidError(f"run {result.get('runId')} failed: {detail}")
    return result


def balance() -> dict[str, Any]:
    return _call("GET", "/wallet/balance")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m collectors.monid")
    sub = ap.add_subparsers(dest="cmd", required=True)
    d = sub.add_parser("discover")
    d.add_argument("query")
    d.add_argument("--limit", type=int, default=10)
    i = sub.add_parser("inspect")
    i.add_argument("provider")
    i.add_argument("endpoint")
    r = sub.add_parser("run")
    r.add_argument("provider")
    r.add_argument("endpoint")
    r.add_argument("input", help="JSON object matching the endpoint's inputSchema")
    sub.add_parser("balance")
    args = ap.parse_args(argv)
    try:
        if args.cmd == "discover":
            out: Any = [
                {k: x.get(k) for k in ("provider", "endpoint", "description", "price")}
                for x in discover(args.query, args.limit)
            ]
        elif args.cmd == "inspect":
            out = inspect(args.provider, args.endpoint)
        elif args.cmd == "run":
            res = run(args.provider, args.endpoint, json.loads(args.input))
            out = {"cost": res.get("cost") or res.get("billing"), "output": res.get("output")}
        else:
            out = balance()
    except (MonidError, httpx.HTTPError, json.JSONDecodeError) as e:
        print(f"monid: {e}", file=sys.stderr)
        return 1
    print(json.dumps(out, indent=2, default=str))
    return 0


if __name__ == "__main__":
    sys.exit(main())
