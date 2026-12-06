import { CATEGORY_LABEL } from "@/components/ui";
import { ago } from "@/lib/format";
import { type Governance, governanceText } from "@/lib/governance";
import { RULES, RULE_ORDER } from "@/lib/rules";
import { CATEGORIES, type Coverage, type FlagRow } from "@/lib/types";

/** The embeddable evidence card (/embed/p/[slug]): plain HTML with inline CSS and no JS, so it loads fast in
 * anyone's iframe. It shows the same evidence as the project page, red flags included (SPEC Phase 8). */

export type EmbedInput = {
  slug: string;
  name: string;
  ticker: string | null;
  launchpad: string;
  coverage: Coverage | null;
  flags: FlagRow[];
  checkedAt: string | null;
  governance: Governance;
};

export const MAX_FLAGS = 4;
const COLOR_ORDER = { red: 0, green: 1, info: 2 } as const;
const ICON = { red: "✕", green: "✓", info: "•" } as const;

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Triggered flags, red first, then rule order; same order as the project page. */
export function topFlags(flags: FlagRow[]): FlagRow[] {
  const order = new Map(RULE_ORDER.map((id, i) => [id, i]));
  return flags
    .filter((f) => f.triggered === true)
    .sort((a, b) => COLOR_ORDER[a.color] - COLOR_ORDER[b.color] || (order.get(a.ruleId) ?? 0) - (order.get(b.ruleId) ?? 0));
}

function bars(coverage: Coverage | null): string {
  if (!coverage) return `<p class="muted">? Not scored yet</p>`;
  const rows = CATEGORIES.map((c) => {
    const s = coverage.scores[c];
    const cells = [0, 1].map((i) => `<i class="${s === null ? "u" : i < s ? "y" : "n"}"></i>`).join("");
    return `<div class="row"><dt>${CATEGORY_LABEL[c]}</dt><dd>${cells}<span>${s === null ? "? Unknown" : `${s}/2`}</span></dd></div>`;
  });
  return `<dl class="bars" aria-label="Evidence coverage, 0 to 2 per area">${rows.join("")}</dl>`;
}

function flagsHtml(flags: FlagRow[]): string {
  const known = flags.filter((f) => f.color !== "info");
  const count = (c: "red" | "green") => known.filter((f) => f.color === c && f.triggered === true).length;
  const unknown = known.filter((f) => f.triggered === null).length;
  const top = topFlags(flags);
  const list = top
    .slice(0, MAX_FLAGS)
    .map((f) => `<li class="${f.color}"><b aria-hidden="true">${ICON[f.color]}</b> ${esc(RULES[f.ruleId]?.title ?? f.ruleId)}</li>`)
    .join("");
  const more = top.length > MAX_FLAGS ? `<li class="muted">+ ${top.length - MAX_FLAGS} more</li>` : "";
  return `<p class="counts"><span class="red">✕ ${count("red")} red</span> <span class="green">✓ ${count("green")} green</span> <span class="muted">? ${unknown} unknown</span></p>
<ul class="flags">${list || `<li class="muted">No flags or notes triggered.</li>`}${more}</ul>`;
}

const CSS = `
:root{--bg:#fff7e8;--card:#fffdf7;--text:#111014;--muted:#4a4552;--line:#e2d5bc;--accent:#2448e0;--empty:#ebdfc8;--grey:#5c5650;--red:#a8232a;--green:#18683f}
.dark{--bg:#111014;--card:#1b1a20;--text:#fff7e8;--muted:#a8a3ae;--line:#33303a;--accent:#c8ff2e;--empty:#2a2830;--grey:#aba6b0;--red:#ff8f7d;--green:#86d6a0}
*{box-sizing:border-box;margin:0}
body{font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;background:transparent;color:var(--text)}
.card{background:var(--card);border:2px solid var(--text);border-radius:16px;padding:16px;max-width:420px}
h1{font-size:18px;line-height:1.2}
.sub,.muted{color:var(--muted)}.sub{font-size:12px;margin-top:2px}
h2{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:14px 0 6px}
.row{display:grid;grid-template-columns:5.5rem auto;align-items:center;gap:8px;padding:1px 0}
dd{display:flex;align-items:center;gap:3px}dd span{margin-left:6px;font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums}
i{display:inline-block;width:20px;height:8px;border-radius:2px}
i.y{background:var(--accent)}i.n{background:var(--empty)}i.u{border:1px dashed var(--grey)}
.counts{font-variant-numeric:tabular-nums}.red{color:var(--red)}.green{color:var(--green)}
.flags{list-style:none;padding:0;margin-top:6px}.flags li{padding:3px 0;border-top:1px solid var(--line)}.flags li.info{color:var(--muted)}
.foot{display:flex;justify-content:space-between;gap:8px;margin-top:14px;font-size:12px;color:var(--muted)}
a{color:var(--text);font-weight:600}
`;

export function embedHtml(p: EmbedInput, siteUrl: string, dark: boolean, now = new Date()): string {
  const href = `${siteUrl}/p/${encodeURIComponent(p.slug)}`;
  const title = `${p.name}${p.ticker ? ` ($${p.ticker.replace(/^\$/, "")})` : ""}`;
  return `<!doctype html><html lang="en"${dark ? ' class="dark"' : ""}><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(title)} · UpNComing evidence</title><link rel="canonical" href="${esc(href)}"><style>${CSS}</style></head>
<body><article class="card">
<h1>${esc(title)}</h1><p class="sub">${esc(p.launchpad)} raise · evidence, not advice</p>
<h2>Evidence coverage</h2>${bars(p.coverage)}
<h2>Flags</h2>${flagsHtml(p.flags)}
<h2>Governance</h2><p class="${p.governance.state === "unknown" ? "muted" : ""}">${esc(governanceText(p.governance))}</p>
<p class="foot"><a href="${esc(href)}" target="_blank" rel="noopener">Full evidence on UpNComing →</a><span>checked ${esc(ago(p.checkedAt, now))}</span></p>
</article></body></html>`;
}
