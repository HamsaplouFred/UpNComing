/** Generated from collectors/flags/rules.py by `python scripts/export_rules.py`. Do not edit. */
export const RULES: Record<string, { title: string; color: "red" | "green" | "info" }> = {
  "repo_young": {
    "title": "Code repo is young",
    "color": "red"
  },
  "no_commits_since_launch": {
    "title": "No commits since launch",
    "color": "red"
  },
  "repo_is_fork_or_template": {
    "title": "Code is a fork or template",
    "color": "red"
  },
  "single_contributor": {
    "title": "Single contributor",
    "color": "red"
  },
  "founder_not_in_repo": {
    "title": "Named founders don't commit",
    "color": "red"
  },
  "mint_authority_unlabelled": {
    "title": "Mint authority not matched to a treasury",
    "color": "red"
  },
  "freeze_authority_active": {
    "title": "Freeze authority active",
    "color": "red"
  },
  "holder_concentration": {
    "title": "Top wallets hold most of the supply",
    "color": "red"
  },
  "low_liquidity": {
    "title": "Low liquidity",
    "color": "red"
  },
  "deployer_dead_tokens": {
    "title": "Deployer launched dead tokens",
    "color": "red"
  },
  "site_down": {
    "title": "Website down",
    "color": "red"
  },
  "runway_short": {
    "title": "Short runway",
    "color": "red"
  },
  "below_raise_price": {
    "title": "Trades below the raise price",
    "color": "red"
  },
  "budget_increase": {
    "title": "Spending increased by vote",
    "color": "red"
  },
  "incident_recent": {
    "title": "Recent security incident",
    "color": "red"
  },
  "lookalike_ticker": {
    "title": "Lookalike ticker",
    "color": "red"
  },
  "no_token_use": {
    "title": "No stated use for the token",
    "color": "red"
  },
  "active_development": {
    "title": "Active development",
    "color": "green"
  },
  "multi_contributor": {
    "title": "Several contributors",
    "color": "green"
  },
  "shipped_release": {
    "title": "Shipped a release",
    "color": "green"
  },
  "product_live": {
    "title": "Product is live",
    "color": "green"
  },
  "authorities_safe": {
    "title": "Token authorities safe",
    "color": "green"
  },
  "doxxed_with_track_record": {
    "title": "Named founder with a public track record",
    "color": "green"
  },
  "independent_traction": {
    "title": "Independent usage evidence",
    "color": "green"
  },
  "long_runway": {
    "title": "Long runway",
    "color": "green"
  },
  "follow_on_funding": {
    "title": "Follow-on funding",
    "color": "green"
  },
  "no_market": {
    "title": "No market yet",
    "color": "info"
  },
  "mcap_below_treasury": {
    "title": "Valued below its treasury",
    "color": "info"
  }
};
export const RULE_ORDER: string[] = ["repo_young", "no_commits_since_launch", "repo_is_fork_or_template", "single_contributor", "founder_not_in_repo", "mint_authority_unlabelled", "freeze_authority_active", "holder_concentration", "low_liquidity", "deployer_dead_tokens", "site_down", "runway_short", "below_raise_price", "budget_increase", "incident_recent", "lookalike_ticker", "no_token_use", "active_development", "multi_contributor", "shipped_release", "product_live", "authorities_safe", "doxxed_with_track_record", "independent_traction", "long_runway", "follow_on_funding", "no_market", "mcap_below_treasury"];
export const METHODOLOGY_VERSION = "3.1";
export const METHODOLOGY_DATE = "2026-12-24";
