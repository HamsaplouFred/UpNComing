"""Settings loaded from the environment / .env. Secrets never live in code."""

from __future__ import annotations

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    database_url: str = "sqlite:///receipts.db"
    github_token: str | None = None
    helius_api_key: str | None = None
    solana_rpc_url: str | None = None
    anthropic_api_key: str | None = None
    llm_model: str | None = None  # defaults to claude-opus-5-5 (collectors/ai/summarize.py)
    llm_effort: str = "medium"
    telegram_bot_token: str | None = None
    xquik_api_key: str | None = None
    monid_api_key: str | None = None  # Monid scraping marketplace (collectors/monid.py)
    # Sorts X posts by topic, sentiment and signal; the API guidance default model.
    # claude-haiku-5-5 costs ~40x less. The cap bounds the AI bill per 3-hourly run.
    triage_model: str = "claude-haiku-5-5"  # sorting posts is simple; ~40x cheaper than Opus
    triage_max_per_run: int = 150  # ~8 runs a day; more than this was a backlog nobody reads
    site_url: str = "http://localhost:3000"
    # People's fund (collectors/fund.py): our Jupiter referral token accounts (comma-separated,
    # from Jupiter's Referral Dashboard) and the fund's own wallet. Unset = fund jobs do nothing.
    fund_fee_token_accounts: str | None = None
    fund_wallet: str | None = None
    star_live_fetch: bool = False
    http_cache_dir: str = ".cache/http"
    # Seconds to reuse a cached raw response. 0 disables the cache (CI and production).
    http_cache_ttl: int = 3600


@lru_cache
def get_settings() -> Settings:
    return Settings()
