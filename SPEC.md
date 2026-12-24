# Build Prompt v2: "Receipts", the evidence layer for onchain startup investing

> **How to use this file:** paste everything below the line into your AI coding agent (Claude Code, Cursor, etc.) as the opening prompt, or save it in the repo root as `SPEC.md` and tell the agent "Build this spec, phase by phase. Stop after each phase so I can review it." "Receipts" is only a working name.
>
> **What changed from v1:** the product is now built **consumer-first**, as a tool investors use every week, with the B2B side (embeds, API, launchpad screening) built on the same data. It covers **every Solana launchpad**, not just Star. It also adds a raises calendar, post-raise tracking, a wallet check and alerts. Scoring was reworked after the first real research pass (see section 5). The seed data is real: 18 checked projects in `seeds/projects.yaml`, with their evidence in `seeds/evidence_2026-12-02.json`.

---

## 0. Your role and how to work

You're the lead engineer on a new product. Build it **phase by phase** in the order below. At the end of each phase:
1. Make sure the phase's **"Done when"** checks pass.
2. Write or update the tests.
3. Commit with a clear message.
4. Stop and give me a short summary: what was built, what's next, and anything I need to decide or supply, such as API keys.

Ground rules:
- **Check every external API against its current official documentation before writing code for it.** The endpoints named here are starting points and may have changed.
- Never hard-code secrets. Put them in `.env`, list them in `.env.example`, and load them through a config module.
- Respect every data source's rate limits and terms of service. Cache responses. Back off on `429`. Where a launchpad has no documented API, write down in README "Decisions" what you used, and check its terms before automating.
- Write small, readable modules. Build working features before clever abstractions.
- If something is ambiguous, pick the simplest reasonable option, write it under "Decisions" in `README.md`, and keep going.

---

## 1. What we're building, and why

**One line:** The place investors go to find onchain startup raises and check the evidence behind them, before they buy and after. Every fact links to its source.

**Background:** this answers Solana's Request for Startups, "Discovery and trading for onchain startup fundraising" (requester: Adam Bergeman, founder of Star.fun). The request asks for *a focused product for an underserved audience*: investors who need founder history, shipped work and repository activity, organised by AI **without presenting speculation as fact**, starting with **utility projects**. Its tooling advice is to start with an offchain research index that links claims to founder records and repo activity.

**What the first research pass showed (2 Dec 2026):**
- The strongest startup raises on Solana are spread across launchpads. MetaDAO held 14 of the 18 best-evidenced projects, and Star had a few real projects among hundreds of near-empty ones. **No single launchpad shows investors the whole picture, and that gap is the product.**
- Demand is huge and blind. Raises are routinely oversubscribed 8x to 127x, so people commit millions with only a social feed to go on.
- What happens after the raise is where most of the useful evidence is: treasury runway, budget votes, whether the code keeps moving, security incidents. Nobody tracks it in one place.

### Scope (decided 2026-12-05)

UpNComing is the aggregator where investors find and check **every early startup token on Solana**, not only MetaDAO and Star raises. That includes tokens from launchpads we have no adapter for and tokens launched with no launchpad at all (seed them with `launchpad: independent`). This follows Solana's Request for Startups, which asks for discovery and evidence about the teams behind early startup tokens and does not name any launchpad.

- **How projects get in:** MetaDAO and Star tokens are found by their own discovery sources; any other Solana token is found from X leads (projects several accounts post about) matched on DexScreener, or seeded by hand in `seeds/projects.yaml`. Every discovered token starts hidden (status `discovered`); the daily job lists it by itself once the evidence passes the bar in `collectors/promote.py` (reachable website, unique ticker, and for X-lead tokens an X account plus a GitHub repo or a multi-page site). The rest wait for an editor.
- **Other chains come later.** Keep new code chain-neutral where that costs nothing, but the site says and shows **nothing about other chains** until the owner decides to add them. Adding a chain later means a `chain` field on projects plus chain-specific token, wallet and price reads, which are Solana-only today.
- Helping investors find projects is still **evidence, not advice**: no buy/sell language.

### Buying and the people's fund (decided 2026-12-05)

The site lets people buy the tokens it covers, and shares part of its fees back with buyers who hold. The model is close to StonkFun's holder rewards, but funded by our swap fee rather than a tax built into each token, because we don't issue the tokens.

**Where people buy**
- **A token with a trading pool:** the project page shows a **Buy panel**: an amount in SOL and one Buy button. Our server asks Jupiter's Swap V2 `/build` for the swap with our fee as a Jupiter platform fee (`platformFeeBps`, `NEXT_PUBLIC_FEE_BPS`, default 200 = 2%; 5% until 2026-12-21, lowered after a project asked to be removed over it), paid inside Jupiter's own swap instruction into the wrapped-SOL account of `NEXT_PUBLIC_FEE_OWNER` (the fee wallet). Jupiter charges no fee of its own on `/build`. Every 5 minutes the `fee-sweep` Cloudflare Worker (`web/workers/sweep.ts`, `web/lib/sweep.ts`) unwraps it and pays 60% to our personal wallet and 40% to the fund; both addresses are fixed in code. The Worker holds the fee wallet's key (`FEE_WALLET_KEY` Worker secret), so that wallet must hold only gas money: a leak exposes at most the fees since the last sweep. (A Hydra on-chain splitter was tried and dropped on 2026-12-09: it keeps 0.5% of every fee.) The visitor's own wallet signs and sends it (Wallet Standard `signAndSendTransaction`; sign-only wallets go through `/api/swap/execute`). History, 2026-12-09: Jupiter's v2 `/order` with a 1% referral fee (capped at 2.55%, Jupiter kept 20%), then two plain SOL transfers added to the swap, which Phantom flagged as a possible drainer. The site never holds keys; only the sweep job does, for the fee wallet. It isn't exclusive: the same token can be bought anywhere else.
- **Wallet sign-in (optional):** Sign-In With Solana. The account is the wallet address and the session is a signed cookie (`SESSION_SECRET`); nothing is stored server-side. Signed in, `/me` shows the wallet's holdings with values and its people's-fund rewards. Browsing and the pasted-address wallet check still need no sign-in.
- **A MetaDAO or Star raise with no pool yet:** the page links to the raise on that launchpad instead. We don't run token sales.
- Every listed project gets the same panel. It is never ranked, highlighted or worded as a recommendation.

**The people's fund (`collectors/fund.py`, numbers are constants there)**
1. **Fees in:** Jupiter pays every swap fee into the fee wallet; every 5 minutes the sweep pays 40% of it to the fund wallet (`FUND_WALLET`).
2. **What the fund buys, every 3 days:** the tracked tokens held by the **most different wallets** that bought through us and still hold. Each token gets at most 20% of that round's budget, so a team buying its own token from many wallets can't steer the fund far.
3. **Payout, weekly:** 50% of every token the fund holds is paid out **in those tokens**. The rest stays in the fund.
4. **Who qualifies:** only wallets that bought through us and **still hold** what they bought. A wallet's score is the fee it paid on each buy × the share of that buy it still holds × a hold factor (days held ÷ 7, at most 1, so a buy counts in full after one payout week; changed from 30 on 2026-12-09). Its payout is its share of all scores.
5. **The anti-gaming rule:** across all rounds, no wallet receives more than **50% of the fees it has paid** (valued when paid out). Anything above that stays in the fund. So paying fees to farm payouts always loses money, however many wallets someone splits across. Tokens with no market price aren't paid out, because the limit can't be checked on them.

**How it runs:** `cli fund sync` (hourly) reads our wallet's wrapped-SOL fee account (and the older fee paths) to record who bought what. `cli fund plan` prints the buy list for the last 3 days' fees (run it every 3 days) and, once a week has passed since the last recorded payout, the payout list. The owner sends the buys and payouts from the fund wallet with their own wallet, then runs `cli fund record <plan.json>`. The code never holds a private key.

### Product thesis: one product with two front doors
1. **For investors (the main product):** free, fast, and worth opening every week. If investors trust it and use it, everything else follows.
2. **For launchpads and funds (B2B):** the same evidence, delivered as an embeddable widget, an API and a screening view. Star's request is exactly this: a discovery layer it can put on its own site. A launchpad gets the most from embedding a tool that is **independent and already trusted by investors**, so neutrality is part of what we sell, not a cost.

Every feature decision gets tested against: *would an investor come back for this without being asked?*

### The investor jobs we solve (in priority order)
1. **"What's raising now or soon, and is it any good?"** A **raises calendar** across all launchpads (live, upcoming, just closed), with each raise linked to its evidence page. This is the hook.
2. **"Should I trust this team?"** The **project page**: team, code, product, token, treasury and an AI summary, every fact sourced.
3. **"Is the thing I already hold still alive?"** **Post-raise tracking**: runway, budget proposals, code activity, incidents and whether the token trades above or below the raise.
4. **"Check my bag."** Paste any Solana wallet address (read-only, nothing to connect or sign) and see the receipts for every startup token it holds.
5. **"Tell me when something changes."** **Alerts** (Telegram first) for raises opening, red flags appearing, budget votes and code going quiet.
6. **"Which of these two is stronger?"** A **compare** view, plus **share cards** for X and Telegram.

**Non-goals for now:** no smart contracts, no token issuance, no custody of user funds (swaps go through Jupiter from the user's own wallet; see "Buying and the people's fund"), and no mandatory accounts (browsing, compare and the wallet check work logged out).

---

## 2. Non-negotiable product rules

1. **Evidence, not advice.** The site never recommends: no "undervalued", "will pump" or anything like it. The neutral Buy panel (same on every project with a pool, never ranked or highlighted) is the only place "buy" appears. Its message is "here's what we found, with sources." Every page has a not-financial-advice footer.
2. **Every fact is traceable.** Each displayed value carries a source link and a "checked X ago" timestamp. If it can't be sourced, it's shown as **Unknown**, never estimated.
3. **Neutral evidence.** B2B customers pay for *access and integration* (embeds, API volume, screening seats), never for how anything is scored or shown. A launchpad that embeds us sees the same evidence everyone else sees, including the red flags on its own projects.
4. **Privacy (UK GDPR applies):**
   - Founders: collect only public, professional information tied to their public role in the project, and only through links they or the project published. **Never try to de-anonymise pseudonymous founders.** No home addresses, family details or personal photos. A `/corrections` page handles correction and removal requests.
   - Users: the wallet check is read-only and **doesn't store the address** unless the user sets up an alert for it. Alert subscriptions store only the Telegram chat id and the watched items. No tracking pixels or ad networks.
5. **Separate claims from checks.** "The team says X" (a claim) is always shown apart from "We checked X" (a check). Company-reported figures, such as MetaDAO's "company-reported runway", are labelled as claims.
6. **Measure evidence, not quality.** Scores show **how much verifiable evidence exists**, broken into categories. They're never one "buy score", and a project is never marked down just because its business doesn't produce public code.

---

## 3. Tech stack

| Layer | Choice | Why |
|---|---|---|
| Data collectors | **Python 3.12**, `httpx`, `pydantic`, `tenacity` | Good fit for scraping and APIs |
| Database | **Postgres** (Neon or Supabase free tier); SQLite allowed locally | Shared by collectors, web app and API |
| ORM / migrations | SQLAlchemy 2 + Alembic (Python); Drizzle or plain SQL (web) | |
| Web app | **Next.js (App Router) + TypeScript + Tailwind**, Recharts | Fast, SEO-friendly pages that work well for sharing |
| AI summaries | Anthropic API (model in env var `LLM_MODEL`) | |
| Solana reads | **Helius** RPC and parsed history (free tier). The public RPCs rate-limit holder lookups, as the first research pass found. | |
| Market data | **DexScreener** API (`/tokens/v1/solana/{mints}`) | |
| Traction data | **DefiLlama** API (TVL, protocol revenue), where a protocol is listed | Independent usage evidence |
| Alerts | **Telegram Bot API** (grammY or python-telegram-bot) | Where crypto users already are |
| Scheduling | GitHub Actions cron | Free |
| Hosting | Vercel (web, API, embed), Neon/Supabase (DB) | Free tiers |

### Repo layout
```
receipts/
  collectors/
    config.py  db.py  models.py  cli.py
    launchpads/            # one adapter per launchpad, same interface
      base.py              # LaunchpadAdapter: list_projects(), list_raises(), project_detail()
      metadao.py
      star.py
    sources/
      github.py  founders.py  onchain.py  market.py  liveness.py
      treasury.py          # treasury balances, runway, budget limits
      governance.py        # proposals and decisions (MetaDAO decision markets, Star proposals)
      defillama.py         # TVL / revenue when listed
      news.py              # optional: incidents and funding news, from sources an editor has approved
    flags/  rules.py  run.py
    scoring/ coverage.py   # evidence-coverage scorecard (section 5)
    ai/      summarize.py  prompts.py
  alerts/                  # Telegram bot + alert evaluator
  migrations/
  seeds/
    projects.yaml          # 18 checked projects (real)
    star_test_cases.yaml   # 26 Star tokens, good red-flag fixtures
    evidence_2026-12-02.json  # first research pass: use as fixtures + backfill
  web/                     # Next.js app: consumer site + /embed + /api
  .github/workflows/
  tests/
  .env.example  README.md  SPEC.md
```

### Environment variables
```
DATABASE_URL=
GITHUB_TOKEN=
HELIUS_API_KEY=
SOLANA_RPC_URL=
ANTHROPIC_API_KEY=
LLM_MODEL=
TELEGRAM_BOT_TOKEN=
SITE_URL=
```

---

## 4. Data model

Every evidence-bearing row has `source_url` and `fetched_at`.

```
launchpads
  id, slug ("metadao" | "star" | ...), name, url, has_public_api (bool), notes

projects
  id, slug (unique), name, ticker, launchpad_id, launchpad_url,
  mint_address, website_url, app_url, docs_url, x_handle, github_owner,
  description, category ("utility" | "other"), launch_date,
  status ("active" | "inactive" | "liquidated" | "removed"), created_at, updated_at

raises
  id, project_id, launchpad_id, status ("upcoming" | "live" | "closed" | "failed"),
  cap_usd, min_usd, committed_usd, oversubscription_x, participants,
  starts_at, ends_at, source_url, fetched_at

repos           id, project_id, owner, name, url, is_primary
people          id, display_name, is_anonymous, github_username, x_handle, website_url
project_people  project_id, person_id, role, source_url

evidence
  id, project_id, person_id?, repo_id?,
  kind ("claim" | "check"),
  category ("team" | "code" | "product" | "token" | "market" | "treasury" | "traction" | "incident"),
  key, value_json, source_url, fetched_at, collector, content_hash
  -- unique (project_id, key, content_hash)

repo_weekly_activity   repo_id, week_start, commits, unique_authors, source_url, fetched_at
token_snapshots        project_id, ts, price_usd, liquidity_usd, volume_24h_usd, fdv_usd,
                       holder_count, top10_pct_raw, top10_pct_wallets_only, source_url
treasury_snapshots     project_id, ts, treasury_usd, monthly_limit_usd, runway_months,
                       runway_is_company_reported (bool), source_url
proposals              project_id, external_id, title, summary, outcome, decided_at,
                       volume_usd, traders, source_url
known_accounts         address, label ("pool" | "treasury" | "vesting" | "multisig" | "exchange"),
                       project_id?, source_url
flags                  id, project_id, rule_id, color, triggered, detail, evidence_ids[], computed_at
coverage_scores        project_id, computed_at, scores_json, total
summaries              id, project_id, body_json, model, evidence_hash, created_at

-- users and B2B (minimal personal data)
alert_subscriptions    id, telegram_chat_id, target_type ("project" | "wallet" | "launchpad"),
                       target, events[], created_at
api_keys               id, org_name, key_hash, plan, rate_limit, created_at
embed_sites            id, org_name, allowed_origins[], created_at
corrections            id, project_id, requester_contact, message, status, created_at
```

---

## 5. Scoring: evidence coverage, version 2

Each category scores **0–2** for how much **verifiable** evidence exists, not for how good the project is. Show the five bars separately. The total is only used for sorting, and the UI must explain this.

| Category | 2 | 1 | 0 |
|---|---|---|---|
| **Traction** | Independent source reports usage or revenue (DefiLlama, onchain revenue, a credible third-party report) | Company-reported usage only, or weak signals | Nothing found |
| **Build activity** | Public non-fork code pushed in the last 30 days (3+ repos), **or** independently verified shipping (an app store release, a changelog with dated releases) | Some public code or shipping evidence, older or thin | None found |
| **Runway** | ≥ 18 months (labelled as company-reported where it is) | 9–18 months | < 9 months or unknown |
| **Market** | Liquidity ≥ $250K **and** ≥ 1,000 holders | One of the two | Neither |
| **Safety** | Freeze authority off; mint authority off or held by a labelled treasury or multisig; no incident | Unlabelled mint authority holder, or an incident resolved with reimbursement | Active freeze authority, or an unresolved incident |

Lessons built in from the first pass:
- The v1 "code" check unfairly marked down closed-source businesses (Credible had the strongest revenue but ranked 5th). "Build activity" now also accepts verified shipping evidence.
- MetaDAO tokens keep a mint authority **by design** (for governed performance tranches). Label the authority as treasury or multisig when it matches an address published on the launchpad page or the project's own site, rather than flagging it red.
- Raw top-10 holder share includes pools, treasuries and locked tranches, so it's misleading. Show `top10_pct_wallets_only` after labelling `known_accounts`, and show the raw figure only as secondary.
- Ties sort by traction, then fewer red flags, then liquidity.

---

## 6. Build phases

### Phase 1: Skeleton, schema and real seed data
- Repo setup, linting (ruff, eslint), formatting, pytest, the migrations for section 4.
- `python -m collectors.cli seed` loads `seeds/projects.yaml` (18 projects) and `seeds/star_test_cases.yaml` (as `status: active`, launchpad star).
- `python -m collectors.cli backfill seeds/evidence_2026-12-02.json` imports the first research pass as evidence rows, so the site has real data from day one.
- **Launchpad adapters:** implement `LaunchpadAdapter` for **MetaDAO** and **Star**. Notes from the first pass:
  - Star: project pages load from `GET https://star.fun/api/projects` (undocumented; check the terms first). It includes `contract_address`, `developer_wallet`, `github_project`, `is_verified` and `team_manual`.
  - MetaDAO: `https://metadao.fi/companies` (paginated, about 24 companies) and `/companies/{slug}` pages, which show the treasury, monthly limit, runway, decisions and links. Mint addresses usually end in `meta` and are easiest to confirm through DexScreener (`dexId: metadao`).
  - Write down in README "Decisions" which access method each adapter uses, and whether the terms allow it.

**Done when:** seed and backfill load cleanly on a fresh DB, both adapters list projects in tests using recorded fixtures, and the tests pass.

### Phase 2: Evidence collectors
Every collector: `--project <slug>` or `--all`, idempotent, writes `evidence` with source and time, retries with backoff, caches raw responses in dev, and logs one line per project. A failure on one project never stops the run.

- **2a. GitHub:** repo metadata (created, pushed, fork/parent, stars, archived), contributors, 52-week commit activity (`stats/commit_activity` returns 202 while computing, so retry), commits since launch, releases, template-README heuristic. Also pick up **GitHub links found on the project's own website**. The first pass found the ordr.trade and Decentralized Compute repos this way.
- **2b. Founders:** only via links in the seed data or on the project's own pages. GitHub account age, top non-fork repos, and whether named founders actually commit to the project's repos. **No identity searching.**
- **2c. Onchain (Helius):** mint account (supply, decimals, mint/freeze authority, Token-2022 extensions), top 20 holders with **owner labelling** against `known_accounts`, deployer wallet and other mints by that deployer.
- **2d. Market:** DexScreener batch lookup → `token_snapshots`. Store "no pool found" as evidence too (the first pass found none for Loyal, DualMint and trace).
- **2e. Liveness:** status, redirects, TLS, title, placeholder detection, and app-store links found on the site.
- **2f. Treasury and runway:** for MetaDAO, the treasury total, monthly limit and runway from the company page and onchain treasury balances. For Star, the treasury figure on the project page. Label company-reported figures as claims.
- **2g. Governance:** proposals and outcomes (MetaDAO decisions, Star proposals) → `proposals`. Budget increases, buybacks and liquidations become evidence, for example "monthly budget raised from $100K to $150K".
- **2h. Traction:** DefiLlama TVL and revenue where the protocol is listed, plus app-store presence.
- **2i. Incidents and funding news (optional, editor-approved):** a small table of incidents and follow-on rounds entered from vetted sources, with a source URL required. Example: Avici's 28 Aug 2026 exploit and reimbursement.

**Done when:** `cli run all --all` fills evidence for all seed projects, re-runs create no duplicates, and each collector has parsing tests on recorded fixtures (no live network in tests).

### Phase 3: Flags and coverage scores
- **Red flags:** `repo_young`, `no_commits_since_launch`, `repo_is_fork_or_template`, `single_contributor`, `founder_not_in_repo`, `mint_authority_unlabelled` (not null **and** not a labelled treasury or multisig), `freeze_authority_active`, `holder_concentration` (wallets-only top 10 > 50%), `low_liquidity` (< $10K), `deployer_dead_tokens`, `site_down`, `runway_short` (< 6 months), `below_raise` (FDV below the total raised), `budget_increase` (a passed proposal raised spending), `incident_recent` (in the last 180 days), `no_market` (no DEX pool found), `lookalike_ticker` (same ticker as another tracked project, different deployer), `no_token_use` (the project's website, read in full, states no use for the token and it has no futarchy treasury; trading fees that fund the team don't count as a use).
- **Green flags:** `active_development`, `multi_contributor`, `shipped_release`, `product_live`, `authorities_safe`, `doxxed_with_track_record`, `independent_traction`, `long_runway` (≥ 18 months), `follow_on_funding`.
- Grey means not enough evidence, shown as "Unknown", never as passing.
- `scoring/coverage.py` implements section 5 and writes `coverage_scores`.

**Done when:** each rule has triggered, not-triggered and unknown tests, and the scorecard reproduces the ranking in `seeds/evidence_2026-12-02.json` within the documented v2 changes. Explain any difference in the PR.

### Phase 4: AI evidence summary
As in v1: neutral summary from evidence only, every sentence cites evidence IDs, `unknowns` list, claims kept separate from checks, banned-word list, strict JSON, validation in code with 2 retries, regenerate only when `evidence_hash` changes. **Add:** a "What changed since last month" section, built from new evidence and proposals, for post-raise tracking.

**Done when:** summaries exist for all seed projects, validation tests cover bad IDs, missing citations and banned words, and a mocked-LLM test runs offline.

### Phase 5: The consumer site (MVP), the main product
Pages:
- **`/` Discover:**
  - **Raises calendar** at the top: live, upcoming and just closed raises across all launchpads, with cap, committed amount, oversubscription, time left, and a link to each project's receipts.
  - **All projects** table below: coverage bars, red/green counts, last code push, runway, liquidity, launchpad, and "checked X ago". Filters for launchpad, category, "has public code", "raising now" and "trading below raise". Search by name or ticker.
- **`/p/[slug]` Project page:** header (links, launchpad, mint with explorer link) → coverage bars → flag checklist → AI summary with citation chips → Team → Build (commit chart with a launch-date line) → Product → Token (wallet-only concentration with labelled accounts) → **Treasury and governance** (runway over time, proposals timeline) → Raw evidence.
- **`/compare?p=a,b,c`:** side-by-side coverage bars, key numbers and flags for up to 3 projects.
- **`/wallet/[address]` Check my bag:** paste an address, look up its token balances via Helius, match them against tracked mints, and show each holding's receipts. Read-only, nothing to connect or sign, and the address is not stored.
- **Watchlist:** stored in the browser (localStorage, wrapped in try/catch), no account needed. A "Get alerts" button opens Phase 7.
- **`/methodology`**, **`/corrections`**, **`/about`** (including the independence statement).
- Design: dark-mode-first, fast, **phone-first** (390px), and every number has a source icon. Server-side rendering with 5-minute revalidation. Pages need good metadata so they get found through search and shared.

**Done when:** all pages render from real DB data, Lighthouse performance and accessibility scores are ≥ 90 on the project page, the mobile layout is checked at 390px, and the wallet check works on a test address holding at least 2 tracked tokens.

### Phase 6: Scheduling, deploy and ops
- Workflows: `market.yml` (hourly), `raises.yml` (every 15 minutes while any raise is live or upcoming), `daily.yml` (GitHub, founders, onchain, liveness, treasury, governance, traction → flags → scores → summaries), `ci.yml`.
- Deploy to Vercel plus Neon/Supabase, `/api/health`, and a freshness check that fails CI if data is more than 48h old.
- README: setup in ≤ 10 commands, how to add a project or a launchpad adapter, and how to tune thresholds.

**Done when:** the site is live, cron jobs have run for 2 days, and a new seed entry shows up after the next run.

### Phase 7: Retention and distribution
- **Telegram bot:** `/watch <ticker>`, `/wallet <address>`, `/raises`. Events: a raise opening in 24h or now live, a new red flag, a budget or treasury proposal passed, no commits for 30 days, liquidity falling more than 50%, an incident added. Plus a weekly digest.
- **Share cards:** OG images per project and per compare view (coverage bars plus the top flags).
- **`/weekly`:** new raises and notable changes from the past 7 days, built to be screenshotted for X.
- A changelog page.

**Done when:** an alert fires end to end in a test chat for each event type, and OG images render in X and Telegram link previews.

### Phase 8: B2B, the same evidence delivered to launchpads and funds
- **Embeddable widget:** a `<script>` tag or iframe (`/embed/p/[slug]`) that shows a project's coverage bars, top flags and a "Full receipts" link. It loads fast and responsively, adapts to light or dark themes, and runs only on allowed origins (`embed_sites`). **It shows exactly the same evidence as the public site**, red flags included.
- **Public read API:** `GET /api/v1/projects`, `/projects/{slug}`, `/projects/{slug}/evidence`, `/raises`. Authenticated with an API key and rate limited per key. Responses carry source URLs. Docs at `/docs/api`.
- **Launchpad screening view:** paste an applicant's GitHub, X, site and wallet to get a pre-listing evidence report (founder repo history, deployer history, site checks). It's the same collectors run on demand, with the same privacy rules, and reports are private to the requesting org.
- **Pitch pack:** a one-page "what your investors can't see today" summary per launchpad, generated from live data. For Star, show its projects next to the cross-launchpad picture.

**Done when:** the widget renders on a test page from an allowed origin and is refused from others, the API passes contract tests, and a screening report generates for a test applicant.

### Phase 9: Monetization (only after real usage, and after checking UK rules)
Don't build any of this until I say so:
1. **Pro (consumers):** unlimited alerts, wallet monitoring, history export. The research itself stays free.
2. **B2B plans:** embed and API tiers by volume, plus screening seats. Under rule 2.3, money buys access, never scores.
3. **Trade button (last):** Jupiter swap with a clearly shown platform fee, non-custodial, signed in the user's own wallet. The research shown never changes based on whether someone trades.

---

## 7. Success measures (track from Phase 5)
- **Consumers:** weekly returning visitors, alert subscribers, wallet checks per week, share-card clicks from X.
- **B2B:** number of live embeds, API keys in use, screening reports run.
- **Trust:** corrections received and resolved, and how fresh the data is.

## 8. Quality bar (every phase)
Tests for parsing, rules, scoring and AI validation (no live network in tests); Python type hints; TypeScript strict; structured logs with a run id; per-project fault isolation; pre-commit secret scan; accessibility (semantic HTML, keyboard navigation, colour never the only signal).

## 9. Start now
Begin with **Phase 1**. Before writing code, reply with (1) the repo tree, (2) any spec decisions you're unsure about, and (3) the API keys and accounts I need to set up. Then build Phase 1 and stop for review.
