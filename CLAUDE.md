# UpNComing

UpNComing (formerly LegWork) is a research site for Solana startup token raises (MetaDAO, Star). It does the investor's legwork: every fact about a project's team, code, product, token and treasury, each with its source. The repo folder is still called `receipts/` (the v2 name) and internal names (Worker `legwork`, R2 `legwork-cache`, the docs under `docs/`) keep the v3 name LegWork; the product name everywhere users see it is **UpNComing**.

State on 2026-12-03: a rough but complete v3 build is live at https://upncoming.xyz (also https://legwork.wilfredlyt50.workers.dev) (Cloudflare Workers + Neon; GitHub Actions fill the database). The owner is reviewing it and will redesign the look in a separate chat. Not built yet: Telegram alerts, launchpad discovery via Helius, X. README "Deploy" has the steps. Redeploying needs the Neon string at build time (`DATABASE_URL=... bun run deploy` in `web/`), because pages are pre-rendered from the live database; it ends by loading every page (`web/scripts/smoke.sh`).

## Scope (decided 2026-12-05)

UpNComing is the aggregator where investors find and check **every early startup token on Solana**, not only MetaDAO and Star raises. That includes tokens from launchpads we have no adapter for and tokens launched with no launchpad at all (seed them with `launchpad: independent`). This follows Solana's Request for Startups, which asks for discovery and evidence about the teams behind early startup tokens and does not name any launchpad.

- **How projects get in:** MetaDAO and Star tokens are found by their own discovery sources; any other Solana token is found from X leads (projects several accounts post about) matched on DexScreener, or seeded by hand in `seeds/projects.yaml`. Every discovered token starts hidden (status `discovered`); the daily job lists it by itself once the evidence passes the bar in `collectors/promote.py` (reachable website, unique ticker, and for X-lead tokens an X account plus a GitHub repo or a multi-page site). The rest wait for an editor.
- **Other chains come later.** Keep new code chain-neutral where that costs nothing, but the site says and shows **nothing about other chains** until the owner decides to add them. Adding a chain later means a `chain` field on projects plus chain-specific token, wallet and price reads, which are Solana-only today.
- Helping investors find projects is still **evidence, not advice**: no recommendations. The one exception is the neutral Buy panel (Jupiter swap with our fee), shown the same way on every project with a pool.
- **Buying and the people's fund:** rules in `SPEC.md` §1 "Buying and the people's fund"; code in `collectors/fund.py` and `web/components/BuyPanel.tsx`. The 50% lifetime payout limit is what makes gaming unprofitable: never raise it to 100% or more.

## Where decisions live

- Scope (which projects belong on the site): the Scope section above, repeated in `SPEC.md` §1.
- Product plan and acceptance criteria: `docs/specs/legwork-v3-epic.md` (epic, 11 children; #1 is specced in full).
- The launch test (5 watched investors by 17 Dec, KILL/CONTINUE on 31 Dec) was **cancelled on 2026-12-05** by the owner; `docs/memos/legwork-launch-test.md` is kept as history only. Nothing is gated on those dates any more.
- Design system: `DESIGN.md` (Observatory). Tokens live in `web/app/globals.css`; components in `web/components/ui.tsx`.

## Rules the design must keep

These are product decisions, not styling. A redesign changes how they look, never what they say.

- **Unknown is never 0 and never passing.** A coverage bar we haven't checked shows a dashed outline and "? Unknown"; a flag we can't decide sits under "Unknown". Totals add only known scores.
- **Three flag colours:** red, green, and grey **notes** (`info`: "No market yet", "Valued below its treasury"). Notes are neutral facts and are never counted in red/green totals.
- **Every fact shows its source and when it was checked** (`Source` component). Claims (what a team says) are labelled apart from checks (what we verified).
- **Evidence, not advice.** No recommendations or buy/sell calls, no scores framed as quality. The neutral Buy panel is the only "buy" on the site. Bars measure how much evidence exists.
- **Every aggregate shows its denominator** ("12 of 40").
- Colour is never the only signal: icons (✕ ✓ • ?) and text labels go with it.
- Default sort is raise date, newest first.

## Pages

`/` Discover (raises calendar + project list) · `/market` Overview · `/changes` What changed · `/coverage` Coverage · `/compare` · `/p/[slug]` project page · `/people` and `/people/[key]` team track records · `/watchlist` (in the browser; saved to the account and with a private Atom alerts feed when signed in with a wallet) · `/wallet` Check my bag · `/methodology` · `/about` · `/corrections`.

## Running and checking

- Dev server: the `receipts-web` config in `.claude/launch.json` (port 3000). Data comes from the local SQLite `receipts.db` (40 projects).
- Production is Cloudflare Workers via `@opennextjs/cloudflare` (`web/wrangler.jsonc`, `web/open-next.config.ts`). Next.js stays pinned at 16.4.6 until the adapter supports 16.5. `bun run preview` (in `web/`) runs the Workers build locally; pages that read the database at request time fail there because the local SQLite file isn't reachable from Workers.
- Web: `cd web && bunx tsc --noEmit -p . && bun test && bun run lint`.
- Python: `.venv/bin/pytest -q && .venv/bin/ruff check .`.
- Flag rules are defined in Python (`collectors/flags/rules.py`); `web/lib/rules.ts` is generated by `python scripts/export_rules.py`, so edit the Python and regenerate.

## Design System
Read DESIGN.md before visual or UI work: it defines the fonts, colors, spacing, and
aesthetic direction. Ask the user before departing from it. When reviewing or QA-ing
UI, flag code that doesn't match DESIGN.md.
