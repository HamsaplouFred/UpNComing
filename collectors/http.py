"""Polite HTTP: retries with exponential backoff on 429/5xx, honours Retry-After, and caches raw
responses on disk in dev (with a TTL) so re-runs don't hammer sources.

Collectors depend on the small `Http` protocol below, so tests swap in a fake that serves
recorded fixtures and never touches the network.
"""

from __future__ import annotations

import hashlib
import json
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol

import httpx
from tenacity import retry, retry_if_exception, stop_after_attempt, wait_exponential

from collectors.config import get_settings

USER_AGENT = "UpNComingBot/0.1 (+evidence research; respects rate limits)"
RETRY_STATUSES = {429, 500, 502, 503, 504}

# Sites whose terms forbid automated access (checked 2 Dec 2026; README "Decisions"). Requests to
# these hosts are refused here, so no collector or adapter can reach them by accident. Remove a host
# only after written permission from its operator.
NO_AUTOMATION_HOSTS = ("metadao.fi", "star.fun")


class BlockedHost(Exception):
    pass


def blocked_host(url: str) -> str | None:
    from urllib.parse import urlparse

    host = (urlparse(url).hostname or "").lower()
    for h in NO_AUTOMATION_HOSTS:
        if host == h or host.endswith("." + h):
            return h
    return None


@dataclass
class Response:
    url: str
    status: int
    text: str
    headers: dict[str, str] = field(default_factory=dict)
    final_url: str | None = None
    redirects: list[str] = field(default_factory=list)
    error: str | None = None  # transport/TLS error, when no response came back

    def json(self) -> Any:
        return json.loads(self.text)

    @property
    def ok(self) -> bool:
        return self.error is None and 200 <= self.status < 300


class Http(Protocol):
    def get(
        self,
        url: str,
        headers: dict[str, str] | None = None,
        *,
        raise_errors: bool = True,
        cache: bool = True,
    ) -> Response: ...

    def post_json(
        self, url: str, body: Any, headers: dict[str, str] | None = None, *, cache: bool = True
    ) -> Any: ...


class RetryableHTTPError(Exception):
    def __init__(self, response: httpx.Response):
        super().__init__(f"{response.status_code} for {response.request.url}")
        self.response = response


def _is_retryable(exc: BaseException) -> bool:
    return isinstance(exc, RetryableHTTPError | httpx.TimeoutException | httpx.ConnectError)


class HttpError(Exception):
    def __init__(self, response: Response):
        super().__init__(f"HTTP {response.status} for {response.url}: {response.error or ''}")
        self.response = response


class HttpClient:
    def __init__(
        self,
        cache_dir: str | None = None,
        cache_ttl: int | None = None,
        timeout: float = 20,
    ):
        s = get_settings()
        self.cache_dir = Path(cache_dir or s.http_cache_dir)
        self.cache_ttl = s.http_cache_ttl if cache_ttl is None else cache_ttl
        self.client = httpx.Client(
            timeout=timeout, headers={"User-Agent": USER_AGENT}, follow_redirects=True
        )

    # --- cache ---
    def _cache_path(self, key: str) -> Path:
        return self.cache_dir / (hashlib.sha256(key.encode()).hexdigest() + ".json")

    def _cache_get(self, key: str) -> Response | None:
        if self.cache_ttl <= 0:
            return None
        path = self._cache_path(key)
        if not path.exists() or time.time() - path.stat().st_mtime > self.cache_ttl:
            return None
        return Response(**json.loads(path.read_text()))

    def _cache_put(self, key: str, resp: Response) -> None:
        if self.cache_ttl <= 0:
            return
        path = self._cache_path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(resp.__dict__))

    # --- requests ---
    @retry(
        retry=retry_if_exception(_is_retryable),
        # 2+4+8+16+32 = 62s total: crosses a 60s rate-limit window (e.g. GeckoTerminal 429)
        wait=wait_exponential(multiplier=2, min=2, max=60),
        stop=stop_after_attempt(6),
        reraise=True,
    )
    def _send(self, method: str, url: str, **kw: Any) -> httpx.Response:
        if blocked_host(url):
            raise BlockedHost(f"{blocked_host(url)} forbids automated access; not requesting {url}")
        resp = self.client.request(method, url, **kw)
        if resp.status_code in RETRY_STATUSES:
            retry_after = resp.headers.get("Retry-After")
            if retry_after and retry_after.isdigit():
                time.sleep(min(int(retry_after), 120))
            raise RetryableHTTPError(resp)
        return resp

    def get(
        self,
        url: str,
        headers: dict[str, str] | None = None,
        *,
        raise_errors: bool = True,
        cache: bool = True,  # False for status checks whose answer changes (job polling)
    ) -> Response:
        key = "GET " + url + json.dumps(headers or {}, sort_keys=True)
        cached = self._cache_get(key) if cache else None
        if cached is None:
            try:
                r = self._send("GET", url, headers=headers)
                cached = Response(
                    url=url,
                    status=r.status_code,
                    text=r.text,
                    headers={k.lower(): v for k, v in r.headers.items()},
                    final_url=str(r.url),
                    redirects=[str(h.url) for h in r.history],
                )
            except RetryableHTTPError as exc:
                cached = Response(url=url, status=exc.response.status_code, text=exc.response.text)
            except httpx.HTTPError as exc:
                cached = Response(url=url, status=0, text="", error=f"{type(exc).__name__}: {exc}")
            # Don't cache 202 ("still computing") or 5xx: those must be retried.
            if cache and (cached.status == 200 or 400 <= cached.status < 500):
                self._cache_put(key, cached)
        if raise_errors and not cached.ok:
            raise HttpError(cached)
        return cached

    def post_json(
        self, url: str, body: Any, headers: dict[str, str] | None = None, *, cache: bool = True
    ) -> Any:
        key = "POST " + url + json.dumps(body, sort_keys=True)
        cached = self._cache_get(key) if cache else None
        if cached is None:
            r = self._send("POST", url, json=body, headers=headers)
            cached = Response(url=url, status=r.status_code, text=r.text)
            if cache and cached.ok:
                self._cache_put(key, cached)
        if not cached.ok:
            raise HttpError(cached)
        return cached.json()
