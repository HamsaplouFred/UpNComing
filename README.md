# UpNComing

The evidence layer for onchain startup raises on Solana: what's raising, and what can actually be
verified about it, with every fact linked to its source. Evidence, not advice. Full spec: `SPEC.md`.

**Scope:** every early startup token on Solana, on any launchpad or none (`launchpad: independent` in
`seeds/projects.yaml`). MetaDAO and Star have adapters; other tokens are found from X leads matched
on DexScreener (`collectors/discovery.py`) or seeded by hand. Discovered tokens stay hidden until promoted. Other chains
are a later step and are not shown on the site yet. See `SPEC.md` §1 "Scope".

**Status:** Phase 6 (scheduling, deploy and ops), on top of Phases 1-5 (schema and seed data,
evidence collectors, flags and coverage scores, AI summaries, the consumer site).

## Setup (local, in 10 commands)

Needs Python 3.11+ and [Bun](https://bun.sh) 1.4+ (Node 20+ also works for the site).

```bash
python3 -m venv .venv && .venv/bin/pip install -e ".[dev]"
cp .env.example .env                    # optional keys: GITHUB_TOKEN, HELIUS_API_KEY, ANTHROPIC_API_KEY
.venv/bin/python -m collectors.cli migrate
.venv/bin/python -m collectors.cli seed
.venv/bin/python -m collectors.cli backfill seeds/evidence_2026-12-02.json
.venv/bin/python -m collectors.cli daily  # every collector, then flags, scores and (with a key) summaries
.venv/bin/python -m collectors.cli hourly # market data, then flags and scores
.venv/bin/python -m pytest
cd web && bun install
bun run dev                              # http://localhost:3000, reads ../receipts.db
```

The same code runs on Postgres: set `DATABASE_URL=postgresql://...` (Neon or Supabase) for both the
collectors and the site. Run the tests against Postgres with `TEST_DATABASE_URL=postgresql://...`.

## Commands

| Command | What it does |
|---|---|
| `cli migrate` | Create or upgrade the schema (Alembic). |
| `cli seed` | Load `seeds/projects.yaml`, `seeds/star_test_cases.yaml` and the known accounts in `seeds/editorial.yaml`. Idempotent. |
| `cli backfill <file>` | Import a research pass as evidence rows. Re-runs add nothing new. |
| `cli run <collector ...\|all> (--project SLUG ... \| --all)` | Run evidence collectors. Exit code 1 if any project errored. |
| `cli score (--project SLUG ... \| --all)` | Compute red/green flags and v2 coverage scores, and print the ranking. |
| `cli summarize (--project SLUG ... \| --all) [--force]` | Write AI evidence summaries. A project is skipped when its evidence hasn't changed since its last summary. |
| `cli hourly` | Market data for every project, then flags and scores. |
| `cli raises` | Only when a raise is live or upcoming: refresh raises from launchpads that allow it, market data for those projects, flags and scores. Otherwise exits immediately. |
| `cli daily [--no-summaries]` | Seed (so new seed entries appear), every other collector, flags and scores, then AI summaries if `ANTHROPIC_API_KEY` is set. |
| `cli freshness [--max-age-hours 48]` | Exit 1 if the newest evidence is older than the limit. |
| `cli adapter <metadao\|star> [--fixture F]` | Print what a launchpad adapter sees. |
| `python scripts/record_fixtures.py [group[/name]]` | Re-record real API responses as test fixtures. |

## Collectors (`collectors/sources/`)

`run all` uses this order. Each project runs in its own savepoint, so one failure never stops the run,
and each project gets one log line per collector.

| Collector | Source | Needs | Writes |
|---|---|---|---|
| `liveness` | the project's website / app / docs URL | - | `product.site:*`, `code.github_links:*`, `product.app_links:*` |
| `github` | GitHub REST API | `GITHUB_TOKEN` (60 req/h without) | `code.repo/contributors/commit_activity/commits_since_launch/releases/readme:<repo>`, `code.github_owner:<owner>`, `repo_weekly_activity` |
| `founders` | GitHub, for usernames published in the seed data only | `GITHUB_TOKEN` | `team.github_account/github_top_repos/commits_to_project:<login>` |
| `onchain` | Solana RPC (Helius) | `HELIUS_API_KEY` | `token.mint`, `token.top_holders`, `market.holder_count`*, `token.deployer`*, `token.deployer_mints`* (*Helius only) |
| `market` | DexScreener `/tokens/v1` (30 mints/request) | - | `market.dexscreener` (incl. "no pool found"), `token_snapshots` |
| `treasury` | editorial claims + onchain balances of labelled treasury accounts | RPC for balances | `treasury.claim:*` (claims), `treasury.onchain:*`, `treasury.runway_computed`, `treasury_snapshots` |
| `governance` | editorial proposals | - | `proposals`, `treasury.proposal:*` |
| `traction` | DefiLlama TVL/revenue, Apple App Store lookup | - | `traction.defillama_tvl/defillama_revenue:<slug>`, `traction.app_store:apple:<id>` |
| `news` | editorial incidents and follow-on funding | - | `incident:*`, `traction.follow_on_funding:*` |

Evidence keys are `<category>.<thing>[:<qualifier>]`. `collectors/evidence.py` is the only write path.
A value seen again only bumps `last_checked_at`, and a changed value adds a new row.

## Flags and scores (`collectors/flags/`, `collectors/scoring/`)

`cli score` reads the latest evidence per key (`flags/view.py`) and derives shared facts
(`flags/metrics.py`). It evaluates 17 red and 9 green rules (`flags/rules.py`) and the five v2
coverage bars (`scoring/coverage.py`). Each rule returns **triggered**, **not triggered** or
**Unknown** (grey). Unknown is never shown as passing, and every triggered flag cites evidence ids.
Each run replaces a project's flags; coverage scores are appended (`scores_json.version = "v2"`,
with a reason and evidence ids per bar). Thresholds are constants at the top of `rules.py` and
`coverage.py`.

| Bar (0-2) | 2 | 1 | 0 |
|---|---|---|---|
| Traction | independent usage/revenue (DefiLlama TVL or revenue > 0, a third-party report) | company-reported or weak signals | none found |
| Build | 3+ non-fork repos pushed in 30 days, **or** verified shipping (App Store listing, GitHub release in 180 days) | some public code, or unverified app links | none |
| Runway | >= 18 months | 9-18 | < 9 or unknown |
| Market | liquidity >= $250K **and** >= 1,000 holders | one of the two | neither |
| Safety | freeze off; mint revoked or labelled treasury/multisig; no incident | unlabelled mint authority, mint not checked, or incident resolved | freeze active, unresolved incident, or not checked |

The total is for sorting only. Ties sort by traction, then fewer red flags, then liquidity.

## AI evidence summaries (`collectors/ai/`)

`cli summarize` builds one JSON pack per project: latest evidence (with ids, kind, source and
first-seen date), every flag, the five coverage bars, and what changed in the last 30 days. It
sends the pack to Claude (`LLM_MODEL`, default `claude-opus-5-5`, effort `LLM_EFFORT`, default
`medium`) and asks for strict JSON in this shape:

```
overview / checks / claims / changes_since_last_month: [{"text": ..., "evidence_ids": [...]}]
unknowns: ["..."]
```

The output is then validated in code (`validate()` in `collectors/ai/summarize.py`):
- It must match the schema exactly.
- Every sentence cites at least one id, and every id is real.
- `claims` cite only claim evidence, and `checks` cite only check evidence.
- `changes_since_last_month` cites only recent changes, and is empty when nothing changed.
- No banned wording appears (advice, price talk, hype, speculation: `BANNED_PATTERNS` in
  `collectors/ai/prompts.py`).

A failed summary is sent back with its errors, up to 2 retries. After that the project errors and
nothing is stored. A summary is regenerated only when `evidence_hash` changes: that's a hash of
the pack, the prompt version and the model. Re-checking an unchanged value doesn't change it.

"What changed since last month" includes:
- each key whose latest value differs from its value at the start of the 30-day window;
- proposals, incidents and funding rounds recorded in the window (a dated event counts only if its
  own date is inside the window).

## The site (`web/`)

Next.js 16 (App Router), TypeScript strict, Tailwind 4, Recharts. Dark-first and phone-first.

| Page | What it shows |
|---|---|
| `/` Discover | Raises calendar (live, upcoming, closed) and the projects table: coverage bars, flag counts, last code push, runway, liquidity, launchpad and "checked X ago". Filters for launchpad, category, has public code, raising now, trading below raise and watchlist, plus search. |
| `/p/[slug]` | Header, coverage bars with reasons, flags, AI summary with citation chips, Team, Build (commit chart with launch line), Product and traction, Token and market, Treasury and governance, and the raw evidence table. |
| `/compare?p=a,b,c` | Up to 3 projects side by side. |
| `/wallet/[address]` | "Check my bag": token balances via RPC matched to tracked mints. Read-only, never cached, `noindex`, `no-referrer`, and the address is not stored. |
| `/methodology`, `/about`, `/corrections` | How scoring works, the independence statement, and a correction/removal form. |

- **Data:** `web/lib/db.ts` reads the same database the collectors write: SQLite through sql.js
  (WebAssembly) locally, Postgres via Neon's HTTP driver (`@neondatabase/serverless`) in production. The site only reads. The one write
  is a correction request. All scores and flags come from the Python side.
- **Caching:** pages revalidate every 5 minutes (ISR). Project pages render on first visit.
- **Checks:** `bun test` (helpers, wallet parsing), `bunx tsc --noEmit`, `bunx eslint .`. CI builds a
  database from the seed data, then builds the site.
- **Flag titles** come from `collectors/flags/rules.py` via `python scripts/export_rules.py`.

## How to...

### Add a project
1. Add an entry to `seeds/projects.yaml`, following the existing ones. `slug`, `name` and `launchpad`
   are required; add `mint_address`, `website_url`, `x_handle`, `github_owner` or `repos`, and
   `team` (each member with the `source_url` where they're named publicly) when known.
2. Run `cli seed` then `cli daily` (or just wait for the next scheduled daily run, which seeds
   first). The project gets evidence, flags, scores and a page.
3. Facts no collector can fetch (a treasury address, a DefiLlama slug, a funding round, an incident)
   go in `seeds/editorial.yaml`, each with a `source_url`.

### Add a launchpad
1. Check the launchpad's terms and robots.txt first, and record what they allow under "Decisions".
   If they forbid automation, add the host to `NO_AUTOMATION_HOSTS` in `collectors/http.py`.
2. Subclass `LaunchpadAdapter` in `collectors/launchpads/<slug>.py` (`list_projects`, `list_raises`,
   `project_detail`), add the launchpad to `LAUNCHPADS` in `collectors/seed.py`, and enable the
   adapter in `allowed_adapters()` in `collectors/ops.py`.
3. Record a real response with `scripts/record_fixtures.py` and test the parser against it.

### Add a collector
Subclass `Collector` in `collectors/sources/`, register it in `collectors/run.py` (and
`DAILY_COLLECTORS` in `collectors/ops.py`), record fixtures, and test the parsers.

### Tune thresholds
- Flags: the constants at the top of `collectors/flags/rules.py` (for example `LOW_LIQUIDITY_USD`,
  `HOLDER_CONCENTRATION_PCT`, `RUNWAY_SHORT_MONTHS`, `REPO_YOUNG_DAYS`).
- Coverage bars: the constants at the top of `collectors/scoring/coverage.py`
  (`MARKET_LIQUIDITY_USD`, `MARKET_HOLDERS`, `BUILD_ACTIVE_REPOS`, `RUNWAY_GOOD`, `RUNWAY_SOME`).
- Then run `cli score --all` (the hourly job does this too). If you rename or add a rule, run
  `python scripts/export_rules.py` so the site's flag titles match, and update the tests.
- AI wording rules: `collectors/ai/prompts.py`. Bump `PROMPT_VERSION` so summaries regenerate.

## Deploy and operations

### One-time setup
1. **Database:** create a Postgres database on Neon or Supabase (free tier) and copy its connection
   string.
2. **GitHub:** push this repo to GitHub. In Settings > Secrets and variables > Actions, add:
   - secrets: `DATABASE_URL` (required), `HELIUS_API_KEY`, `ANTHROPIC_API_KEY`, and optionally
     `GH_PAT` (more GitHub API headroom than the built-in token);
   - variables: `LLM_MODEL` (default `claude-opus-5-5`), `LLM_EFFORT` (default `medium`).
3. **First data:** run the `daily` workflow by hand (Actions > daily > Run workflow). It migrates,
   seeds and collects. To include the research pass, run
   `DATABASE_URL=... python -m collectors.cli backfill seeds/evidence_2026-12-02.json` once.
4. **Site (Cloudflare Workers, $5/month paid plan):** from `web/`:
   - `bunx wrangler login` (opens your Cloudflare account in the browser);
   - `bunx wrangler r2 bucket create legwork-cache` (once; stores cached pages);
   - `bunx wrangler secret put DATABASE_URL` and `bunx wrangler secret put HELIUS_API_KEY`;
     set `SITE_URL` (the public URL) under `vars` in `wrangler.jsonc`;
   - `DATABASE_URL=<neon url> bun run deploy` (the build prerenders pages, so it needs the database too; it builds in UTC and then loads every page with `scripts/smoke.sh`, failing on errors or raw dates). Between build and upload it deletes `.open-next/cache/__fetch`: every Neon query is a `fetch()` that Next caches there, some responses are several MB, and OpenNext's R2 upload Worker fails on those (Dec 2026). The pages' own cache still uploads, 4 files at a time (at 25, ~1 MB pages needed several retries); the queries simply run again when a page next refreshes.
   The domain is set in `wrangler.jsonc` ("routes"); the zone must be on the same Cloudflare account.
5. **Buying and the people's fund (optional):** set `NEXT_PUBLIC_FUND_WALLET` in `web/.env.production`
   and `NEXT_PUBLIC_FEE_OWNER` (our wallet; optionally `NEXT_PUBLIC_FEE_BPS`, default 500 = 5%).
   Jupiter takes the fee inside each swap into that wallet's wrapped-SOL account (the first buy creates
   it). The `fee-sweep` Worker pays 60% to our personal wallet and 40% to the fund every 5 minutes:
   in `web/`, `bunx wrangler secret put FEE_WALLET_KEY -c wrangler.sweep.jsonc` (that wallet's private
   key; keep only ~0.01 SOL in it) and the same for `HELIUS_API_KEY` (the public RPC refuses
   Workers), then `bun run deploy:sweep`. Then:
   - put `FUND_WALLET` in `.github/workflows/market.yml` (the hourly `fund sync` reads buys from it)
     and in your local `.env` for `cli fund plan`;
   - every 3 days: `cli fund plan --out round.json` and send its buys from the fund wallet yourself;
     when it says `payouts_due` (weekly), send the payouts too, then `cli fund record round.json`. Rules: `SPEC.md` §1.
6. **Check:** open `/api/health`. It returns 200 with `"status": "ok"` when the database is reachable
   and the data is under 48 hours old.

### Schedules (`.github/workflows/`)
| Workflow | When | Does |
|---|---|---|
| `market.yml` | hourly (:07) | `cli hourly` |
| `raises.yml` | manual for now | `cli raises` (no-op unless a raise is live or upcoming). Turn the 15-minute schedule back on when a launchpad feed exists. |
| `daily.yml` | 05:17 UTC | `cli daily`, then `cli freshness` |
| `freshness.yml` | every 6 h | fails if data is over 48 h old |
| `ci.yml` | every push | lint and tests (SQLite and Postgres), site build, production freshness |

Jobs that write to the database share one concurrency group, so they never overlap. A job fails
(and GitHub emails you) when a collector errors on more than half the projects it ran for, or when
data goes stale. GitHub pauses scheduled workflows after 60 days without a commit; re-enable them in
the Actions tab.

## Layout

```
collectors/
  config.py db.py models.py logs.py http.py evidence.py editorial.py   shared plumbing
  seed.py backfill.py cli.py run.py
  launchpads/ base.py metadao.py star.py                  one adapter per launchpad
  sources/    base.py solana.py + one module per collector
migrations/        Alembic (the only owner of the schema)
seeds/             curated input data (projects, research pass, editorial facts)
scripts/           fixture recorder
tests/fixtures/    offline fixtures (see tests/fixtures/README.md)
```

## Decisions

Simplest reasonable choices where the spec was open. Change any of them by editing here first.

### Phase 1
1. **Repo location.** `receipts/` is its own git repo inside the working folder, kept apart from
   the unrelated `gstack/` checkout next to it.
2. **Python 3.11+.** The build machine has Python 3.11.4 and no 3.12. The code targets 3.11 syntax
   and CI runs 3.12, so it works on both.
3. **One schema, two databases.** SQLite locally and in tests, Postgres in production. Spec array
   columns (`flags.evidence_ids`, `alert_subscriptions.events`, `embed_sites.allowed_origins`) are
   JSON columns. Enum-like columns are strings validated in code. All timestamps are UTC.
4. **Alembic owns the schema.** The web app (Phase 5) will read with plain SQL rather than Drizzle,
   so there is only one place migrations come from.
5. **Columns added beyond section 4:**
   - `evidence.last_checked_at`: the unique key `(project_id, key, content_hash)` means a re-check
     that finds the same value adds no row, so "checked X ago" needs its own column. `fetched_at`
     stays as "first seen".
   - `projects.deployer_wallet`, `projects.launchpad_verified`: from `star_test_cases.yaml`. Both are
     launchpad claims for the onchain collector to confirm.
   - `projects.curator_notes`: the seed `notes`. Things to check, never shown as evidence.
   - `raises.raised_usd`: amount the project accepted, needed for the `below_raise` flag.
6. **Seed merge.** Four slugs appear in both seed files. `projects.yaml` wins on any field it sets;
   `star_test_cases.yaml` only fills empty fields. Repos and team are merged.
7. **People are never merged on a name alone.** They match on a published GitHub or X handle, or on
   the same name within the same project. `is_anonymous` stays empty (Unknown): it is never inferred.
8. **Backfill mapping** (full table in `collectors/backfill.py`):
   - MetaDAO runway is stored as a **claim** (company-reported). Traction lines are claims when the
     text says "company claim" or every source is the launchpad itself (fixed in Phase 2; Phase 1
     marked them all as checks).
   - Market, holder, raise and authority figures are **checks** sourced to the URLs in the research
     file.
   - `valuation` is stored as `market.valuation_usd`, not as FDV, because the file doesn't say which
     it is. The market collector records FDV directly.
   - Token authority notes use the Solana Explorer page for the mint as their source link.
   - The research pass's free-text `flags` and `team` lines are not imported (they are curator notes,
     and Phase 3 computes flags from rules). Values without a source, such as "None found." traction,
     are not imported either, so they show as Unknown.
   - Research-pass scores go into `coverage_scores` with `version: v1-research-pass`, so Phase 3 can
     compare v2 against them.
9. **Launchpad access (checked 2 Dec 2026).** Both launchpads forbid automated access, so
   `collectors/http.py` refuses any request to `metadao.fi` or `star.fun`
   (`NO_AUTOMATION_HOSTS`). The liveness collector skips those hosts too (Star's own token site is
   star.fun). A host comes off that list only with written permission from its operator.
   - **MetaDAO:** the Terms of Service (updated 29 Jun 2026) forbid using "any robot, spider, or
     other automatic device… to access the Services… including monitoring or copying", and the site
     is behind a Vercel bot checkpoint. The adapter confirms MetaDAO tokens through DexScreener
     (`dexId: metadao`) for the seeded mints. Since 6 Dec 2026 `collectors/sources/futarchy.py` reads
     each DAO (treasury vault, Squads multisig) and its proposals straight from the futarchy program
     onchain (public chain data; layouts from MetaDAO's published source, BSL-licensed code that we
     read but don't run). Proposal titles and raise data are offchain and still need MetaDAO.
   - **Star:** the Terms of Use (last updated 16 Jan 2025, section 21.1(i)) forbid "web crawlers,
     bots, spiders or other automatic devices… to access, obtain, copy or monitor any part of the
     platform", and `robots.txt` has `Disallow: /api/`. The adapter stays off (`STAR_LIVE_FETCH=false`
     plus the host block). Star requested this product in the Solana RFS, so permission or an official
     feed is the natural next step. *Owner decision needed.*
10. **Star raises.** `list_raises()` returns nothing for both adapters. Guessing field names would put
    made-up data on the calendar.

### Phase 2
11. **External APIs checked against current docs (2 Dec 2026):**
    - DexScreener `/tokens/v1/{chain}/{addresses}`: up to 30 addresses, 300 requests/minute. Its API
      terms allow commercial use, but not "a product or service whose primary purpose is to compete
      directly with DEX Screener". Receipts is a research product, not a trading terminal. Revisit this
      before the Phase 9 trade button.
    - Helius free tier: 10 RPC req/s, 2 DAS req/s, 1M credits/month.
    - DefiLlama free API: TVL from `/protocol/{slug}`, revenue from
      `/summary/fees/{slug}?dataType=dailyRevenue`. There's no numeric rate limit; 429 means use the
      pro API.
    - GitHub REST version 2022-11-28.
12. **Churn control.** Exact market numbers live in `token_snapshots` (one row per project per hour,
    shared by the market and onchain collectors). Evidence rows round liquidity, volume, FDV, TVL,
    holder counts and stars to 2 significant figures, so an hourly run only adds a row when something
    meaningfully changes.
13. **Wallets-only holder share.** `top10_pct_wallets_only` excludes holders labelled in
    `known_accounts`, plus any owner that is a PDA (off the ed25519 curve), meaning program-controlled
    accounts such as pools, vaults and vesting contracts. These show as label `program`. The raw figure
    is kept alongside.
14. **Helius-only parts.** Holder count (DAS `getTokenAccounts`, capped at 10,000 accounts) and the
    deployer check (fee payer of the mint's first transaction via `getTransactionsForAddress`, plus
    mints it created in its first 100 transactions) only run on a Helius RPC URL. Every public RPC
    tried refuses `getTokenLargestAccounts`, so those fixtures are synthetic (`tests/synthetic.py`)
    until a key is set.
15. **Treasury and governance** come from `seeds/editorial.yaml` (editor-entered, sourced) and from
    onchain balances of accounts labelled `treasury`/`multisig`. Computed runway counts stablecoins
    only. Reading MetaDAO's decision markets onchain (from its program IDL) is not built yet.
16. **Editor-approved facts** live in `seeds/editorial.yaml`, and every entry needs a source URL.
    Facts in the research file without a URL (the Avici exploit, Umbra's previous $100K budget) are
    listed there as "not added yet".
17. **Liveness placeholder rule.** A phrase like "coming soon" only marks a placeholder when it's in
    the page title or the page has under 1,500 characters of text. Real sites say "feature X coming
    soon" (Umbra did).
18. **Privacy.** Founders are looked up only through GitHub usernames the seed data published.
    Apple's seller/developer name is not stored, because for individual developers it's a personal
    name that could de-anonymise a pseudonymous founder. The fixture recorder strips personal
    profile fields (name, location, bio, email, seller) before writing.
19. **Build machine TLS.** curl and the system browser on the build machine reject star.fun's and
    DexScreener's certificates (a macOS trust-store issue), but Python's certifi bundle accepts them.
    The collectors use Python, so this doesn't affect them.

### Phase 3
20. **Unknown is not a pass, and absence is not proof.** `follow_on_funding` and `incident_recent`
    are Unknown when nothing is recorded; `follow_on_funding` can never be "not triggered".
    `budget_increase` is Unknown for Umbra, because the previous budget isn't sourced.
21. **Rule definitions where the spec named the rule but not the test:**
    - `repo_young`: the oldest repo was created less than 90 days before the token launch (or after
      it).
    - `repo_is_fork_or_template`: only when *no* original repo exists (fork, generated from a
      template, or a template README).
    - `single_contributor`: at most 1 human contributor on every repo; `multi_contributor` needs 3+.
    - `deployer_dead_tokens`: 2+ other tokens from the same deployer with no pool or under $1K
      liquidity. The market collector now looks up the deployer's other mints.
    - `low_liquidity` is Unknown when there is no pool, so it isn't double-counted with `no_market`.
    - `lookalike_ticker`: same ticker, different deployer (onchain-checked, or else the launchpad's
      claim, which `cli seed` now records as `token.deployer_claim` evidence so the flag can cite
      it). Both COMPUTE tokens trigger it; the two PULLFUN tokens share a deployer, so they don't.
    - `doxxed_with_track_record` is shown as "Named founder with a public track record": a GitHub
      account the project linked that is 2+ years old and commits to the project's repos. It never
      judges whether anyone is anonymous.
22. **Research-pass notes become structured evidence.** Backfill parses the research file's safety
    and code notes with explicit, tested patterns (`parse_safety_note`, `parse_code_detail`), and
    applies its statement that the freeze authority was null for all 18 mints. Unrecognised wording
    stays Unknown. The research pass's own traction judgement is kept as `research_strength`, and
    a company claim is capped at 1. Live onchain or collector evidence always beats these.
23. **Comparison with the research pass** (`tests/test_scoring.py`). From the research evidence
    alone, v2 reproduces all 90 category scores (18 projects x 5 bars) and the ranking, with one
    difference: the new tie-break (fewer red flags) puts **trace above star-stargwr5**, because Star
    is valued below its raise ($410K vs $451K raised). With live evidence, the documented v2 changes
    show up:
    - **Solomon and Loyal: traction 1 to 2.** DefiLlama TVL counts as independent usage, even though
      Solomon's DefiLlama revenue is $0.
    - **Trace: build 0 to 2.** Its App Store listing is verified shipping, the change made so that
      closed-source products aren't marked down.
    - **Three Star tokens (Elite Gold Academy, THINK, Xcursions): build 2.** Same reason.
    - **Umbra and Omnipair: safety 2.** The research pass matched their mint authorities to a
      published treasury and multisig. The full addresses are truncated in the research file, so
      add them to `known_accounts` for the onchain check to label them too.

### Phase 4
24. **Model call.** Official `anthropic` SDK (2.x), structured outputs (`output_config.format`),
    adaptive thinking (the default on Claude Opus 5.5), effort `medium`. The frozen system prompt
    is marked for prompt caching (it may be under the model's minimum cacheable length, in which
    case it simply isn't cached). On models that support it, refusals fall back to another model
    server-side (`fallbacks: "default"`). Turn that off by choosing a model outside
    `FALLBACK_MODELS`. A refusal that remains is an error for that project, not a retry.
25. **Banned wording** is matched on word boundaries, so factual phrases still pass ("buys back
    tokens", "investors including DBA", "said it would reimburse"). Speculation words ("likely",
    "probably", "expected to") are banned too, because the summary must not present guesses as
    facts.
26. **Long lists inside evidence values are trimmed** in the pack (top holders, contributors,
    deployer mints: first 5 plus a total). That keeps a pack around 3K tokens. Nothing else is
    cut.
27. **Credentials.** A key in `.env` is passed to the SDK explicitly (the SDK reads only the process
    environment or an `ant auth login` profile). Missing or rejected credentials stop the whole run
    with a clear message instead of failing all 40 projects one by one.
28. **Not done yet:** generating real summaries for the seed projects. There was no API key on the
    build machine. Every path, including the real client's request shape, is tested offline with a
    fake model.

### Phase 5
29. **Bun instead of Node locally.** The build machine has Bun and no Node. Scripts run Next with
    `bun --bun`. Production runs on Cloudflare Workers through `@opennextjs/cloudflare`.
30. **Next.js 16 without Cache Components.** The previous caching model (`export const revalidate =
    300`) is simpler for a read-mostly site and is still supported. Project pages use an empty
    `generateStaticParams`, so they're ISR without needing the database at build time.
31. **sql.js for local SQLite.** It's pure WebAssembly: no native module to compile under Bun. It is
    bundled rather than external, because Turbopack's externals don't resolve under the Bun runtime.
32. **TypeScript 6, not 7.** typescript-eslint doesn't support TS 7 yet.
33. **Raises calendar** shows the 18 closed raises from the research pass ("date not recorded").
    Live and upcoming stay empty, with an explanation, until a launchpad allows a feed.
34. **Wallet check** uses `getTokenAccountsByOwner` on both token programs: Helius when
    `HELIUS_API_KEY` is set, else `SOLANA_RPC_URL`, else the public mainnet RPC (which answers this
    call). Verified live on Star's deployer wallet (1 tracked token). A wallet with 2+ tracked tokens
    is covered by a mocked test; none of the 26 published deployer wallets holds two.
35. **Lighthouse (mobile, production build):** project pages scored performance 99, accessibility
    100, best practices 100, SEO 100. Discover scored 99/100/100/100. No page scrolls sideways at
    390px.
36. **"Get alerts"** is a disabled placeholder until Phase 7 (Telegram).

### Phase 6
37. **One `DATABASE_URL` for everything.** The collectors accept `postgres://` and `postgresql://`
    and add the psycopg driver themselves; the site uses the URL as-is.
38. **Scheduling on GitHub Actions, private repo.** A private repo gets 2,000 free Actions minutes
    a month. Each run is billed as at least one minute, so a 15-minute raises job would use about
    2,900 minutes on its own. While no launchpad feed exists it has nothing to do, so `raises.yml`
    is manual-only. The rest should fit in the free minutes; that's an estimate until the jobs
    have run for a while. When a feed arrives, re-enable its schedule (commented in the file) and
    budget for the extra minutes, or run it less often. GitHub's cron can start runs late during
    busy periods.
39. **Failure rule.** A job fails only on systemic problems (a collector erroring for more than half
    of its projects, missing credentials, stale data), not when one project's site is down.
40. **Postgres tested locally** with an embedded server (`pgserver`). The full test suite (134 tests)
    and the whole pipeline (migrate, seed, backfill, collectors, hourly, raises, freshness) pass on
    Postgres, as does the site's data layer, including the corrections write. CI repeats the suite
    against a Postgres 16 service container.
41. **Hosting is Cloudflare Workers** (decided 2026-12-03 for cost: $5/month vs Vercel Pro $20).
    Next.js is pinned to 16.4.6 because adapter 1.20.19 breaks on Next 16.5 (a startup read of
    `functions-config-manifest.json` it doesn't patch). Unpin when the adapter supports 16.5.
    Postgres goes through Neon's HTTP driver (one fetch per query): postgres.js over TCP failed on Workers with a `releaseLock()` error.
42. **The daily job seeds before collecting**, so a project added to `seeds/projects.yaml` appears
    on the next run (`tests/test_ops.py`).

## Rules this code enforces
Every evidence row has a `source_url` and a timestamp. Claims and checks are separate (`kind`).
Missing values stay missing. No personal data beyond public, role-related links. Sites whose terms
forbid automation are never requested. AI summaries cite evidence in every sentence and never give
advice.
