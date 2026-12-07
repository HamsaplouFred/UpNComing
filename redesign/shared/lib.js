// Shared data + formatting for both redesign prototypes. Product rules kept: unknown is never 0,
// notes (info) never count in red/green totals, every aggregate shows its denominator.
export const AREAS = ["traction", "build", "runway", "market", "safety"];
export const AREA_LABEL = { traction: "Traction", build: "Code", runway: "Runway", market: "Market", safety: "Token safety" };
export const REAL = "https://upncoming.xyz";

export async function loadProjects(base = "../shared/") {
  const res = await fetch(base + "data.json");
  if (!res.ok) throw new Error(`Could not load project data (${res.status})`);
  return (await res.json()).map(derive);
}

function derive(p) {
  const count = (color, state) => p.flags.filter((f) => f.color === color && f.state === state).length;
  const unknownFlags = p.flags.filter((f) => f.state === "unknown" && f.color !== "info").length;
  const scores = AREAS.map((a) => p.coverage?.[a] ?? null);
  const known = scores.filter((s) => s !== null);
  return {
    ...p,
    red: count("red", "yes"),
    green: count("green", "yes"),
    notes: p.flags.filter((f) => f.color === "info" && f.state === "yes"),
    unknownFlags,
    checkedFlags: p.flags.filter((f) => f.color !== "info").length - unknownFlags,
    totalFlags: p.flags.filter((f) => f.color !== "info").length,
    knownAreas: known.length,
    evidence: known.reduce((a, b) => a + b, 0),
    raised: p.raise?.raised_usd ?? null,
    date: p.raise?.ends_at || p.launchDate || null,
  };
}

export function money(n) {
  if (n === null || n === undefined) return "Unknown";
  if (n >= 1e6) return `$${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
  if (n >= 1e3) return `$${Math.round(n / 1e3)}K`;
  if (n >= 1) return `$${Math.round(n)}`;
  return `$${n.toFixed(n === 0 ? 0 : 2)}`;
}

export function date(d) {
  if (!d) return "Date unknown";
  return new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export const shot = (p, base = "../shared/") => (p.shot ? `${base}tiles/${p.slug}.webp` : null);
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url ?? ""; } };
export const param = (k) => new URLSearchParams(location.search).get(k);

export function filterSort(list, { q = "", pad = "all", sort = "new" }) {
  const needle = q.trim().toLowerCase();
  const out = list.filter((p) =>
    (pad === "all" || p.launchpad === pad) &&
    (!needle || [p.name, p.ticker, p.category, p.launchpad].some((v) => (v ?? "").toLowerCase().includes(needle))));
  const by = {
    new: (a, b) => (b.date ?? "").localeCompare(a.date ?? "") || a.name.localeCompare(b.name),
    raised: (a, b) => (b.raised ?? -1) - (a.raised ?? -1),
    evidence: (a, b) => b.evidence - a.evidence || b.knownAreas - a.knownAreas,
    name: (a, b) => a.name.localeCompare(b.name),
  }[sort];
  return [...out].sort(by);
}

export const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
