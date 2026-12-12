/**
 * The due-diligence export: one Markdown file with what the project page shows, every cited fact
 * listed with its source and check date at the end. The reader's own notes are added in the
 * browser (components/ResearchNotes.tsx), so they never have to leave it unless saved to an account.
 */
import { type Cited, isBrief, QUESTION_KEYS, QUESTIONS } from "./brief";
import { liquidityOf, runwayOf, type ProjectDetail } from "./data";
import { date, raised as raisedText, usd } from "./format";
import { RULE_ORDER, RULES } from "./rules";

const line = (s: string) => s.replace(/\s+/g, " ").trim();

export function memoMarkdown(p: ProjectDetail, siteUrl: string, now = new Date()): string {
  const cited = new Set<number>();
  const cite = (s: Cited) => {
    s.evidence_ids.forEach((i) => cited.add(i));
    return s.evidence_ids.length ? ` ${s.evidence_ids.map((i) => `[${i}]`).join("")}` : "";
  };
  const out: string[] = [];
  const ticker = p.ticker ? ` ($${p.ticker})` : "";
  out.push(`# ${p.name}${ticker}: due diligence`, "");
  out.push(
    `Exported from UpNComing on ${date(now.toISOString())}: ${siteUrl}/p/${p.slug}`,
    "Evidence, not advice. Numbers in brackets are evidence items, listed with their sources at the end. Unknown means not verified, never zero.",
    "",
  );

  const { liq, noPool } = liquidityOf(p.latest);
  const runway = runwayOf(p.latest);
  const known = p.flags.filter((f) => f.color !== "info");
  const red = known.filter((f) => f.color === "red" && f.triggered === true).length;
  const green = known.filter((f) => f.color === "green" && f.triggered === true).length;
  const unknown = known.filter((f) => f.triggered === null).length;
  out.push("## At a glance", "");
  out.push(
    `- Launchpad: ${p.launchpad.name}`,
    `- Category: ${p.category === "utility" ? "Utility" : "Other (not shown to be a utility project yet)"}`,
    `- Launched: ${date(p.launchDate)}`,
    `- Raised: ${p.raised !== null ? raisedText(p.raised) : "Unknown"}`,
    `- Liquidity: ${noPool ? "No pool" : liq.value !== null ? usd(liq.value, { compact: true }) : "Unknown"}`,
    `- Runway: ${runway.value !== null ? `${runway.value} months${runway.companyReported ? " (company-reported claim)" : ""}` : "Unknown"}`,
    `- Flags: ${red} red, ${green} green, ${unknown} unknown, of ${known.length}`,
    "",
  );

  if (p.summary) {
    const b = p.summary.body;
    out.push(`## Research brief (written by AI from the evidence, ${date(p.summary.createdAt)})`, "");
    b.overview.forEach((s) => out.push(`${line(s.text)}${cite(s)}`, ""));
    if (isBrief(b)) {
      for (const k of QUESTION_KEYS) {
        const a = b.brief[k];
        out.push(`### ${QUESTIONS[k]}`, "");
        a.sentences.forEach((s) => out.push(`- ${s.kind === "claim" ? "(claim) " : ""}${line(s.text)}${cite(s)}`));
        a.not_verified.forEach((g) => out.push(`- Not verified: ${line(g)}`));
        out.push("");
      }
    } else {
      b.checks.forEach((s) => out.push(`- ${line(s.text)}${cite(s)}`));
      b.claims.forEach((s) => out.push(`- (claim) ${line(s.text)}${cite(s)}`));
      out.push("");
    }
    if (b.changes_since_last_month.length) {
      out.push("### What changed in the last 30 days", "");
      b.changes_since_last_month.forEach((s) => out.push(`- ${line(s.text)}${cite(s)}`));
      out.push("");
    }
    if (b.unknowns.length) {
      out.push("### Biggest gaps", "");
      b.unknowns.forEach((u) => out.push(`- ${line(u)}`));
      out.push("");
    }
  } else {
    out.push("## Research brief", "", "No brief yet: it is written after the daily checks.", "");
  }

  out.push("## Flags", "");
  const order = (id: string) => (RULE_ORDER.indexOf(id) + 1 || 999);
  for (const f of [...p.flags].sort((a, b) => order(a.ruleId) - order(b.ruleId))) {
    const mark = f.triggered === null ? "? unknown" : f.color === "info" ? "• note" : f.triggered ? (f.color === "red" ? "✕ red" : "✓ green") : "– not triggered";
    if (f.color === "info" && f.triggered !== true) continue;
    f.evidenceIds.forEach((i) => cited.add(i));
    out.push(`- ${mark}: ${RULES[f.ruleId]?.title ?? f.ruleId}${f.detail ? `. ${line(f.detail)}` : ""}${f.evidenceIds.length ? ` ${f.evidenceIds.map((i) => `[${i}]`).join("")}` : ""}`);
  }
  out.push("");

  out.push("## Team", "");
  if (!p.people.length) out.push("No team members are named in the public sources checked.");
  for (const m of p.people) {
    const links = [m.xHandle && `X @${m.xHandle}`, m.github && `GitHub ${m.github}`, m.linkedin && `LinkedIn ${m.linkedin}`].filter(Boolean).join(", ");
    out.push(`- ${m.name} (${m.role})${m.anonymous ? ", goes by a pseudonym" : ""}${links ? `: ${links}` : ""}. Source: ${m.sourceUrl}`);
  }
  out.push("");

  const byId = new Map(p.evidence.map((e) => [e.id, e]));
  const sources = [...cited].sort((a, b) => a - b).flatMap((i) => (byId.has(i) ? [byId.get(i)!] : []));
  if (sources.length) {
    out.push("## Sources", "");
    for (const e of sources) out.push(`[${e.id}] ${e.kind}, ${e.key}: ${e.sourceUrl} (checked ${date(e.lastCheckedAt)})`);
    out.push("");
  }
  return `${out.join("\n").trimEnd()}\n`;
}

export function memoFilename(slug: string, now = new Date()): string {
  return `${slug}-due-diligence-${now.toISOString().slice(0, 10)}.md`;
}
