import type { Metadata } from "next";
import { BoreHead } from "@/components/BoreHead";
import { BoreTunnel } from "@/components/BoreTunnel";
import { listProjects, listRaises } from "@/lib/data";
import { query } from "@/lib/db";
import { usd } from "@/lib/format";
import { RULES, RULE_ORDER } from "@/lib/rules";

export const metadata: Metadata = {
  title: "Market overview",
  description: "Every tracked raise in one view, with how many projects each number is based on.",
  alternates: { canonical: "/market" },
};
export const revalidate = 2700; // 45 min: data jobs run hourly, and faster refresh drained Neon network transfer

const COLOR_CLS = { red: "text-red", green: "text-green", info: "text-muted" } as const;
const GROUPS = [
  { color: "red", title: "Red flags", icon: "✕" },
  { color: "green", title: "Green flags", icon: "✓" },
  { color: "info", title: "Notes", icon: "•" },
] as const;

export default async function MarketPage() {
  const [projects, raises, flagRows] = await Promise.all([
    listProjects(),
    listRaises(),
    query<{ rule_id: string; triggered: unknown; n: unknown }>("SELECT rule_id, triggered, COUNT(*) AS n FROM flags GROUP BY rule_id, triggered"),
  ]);
  const n = projects.length;
  const raised = raises.filter((r) => r.raisedUsd !== null);
  const totalRaised = raised.reduce((s, r) => s + (r.raisedUsd ?? 0), 0);
  const withMarket = projects.filter((p) => !p.noPool).length;
  const raiseSlugs = new Set(raises.map((r) => r.slug));
  const noRaise = projects.filter((p) => !raiseSlugs.has(p.slug)).length;
  const byPad = Object.entries(
    projects.reduce<Record<string, number>>((acc, p) => ({ ...acc, [p.launchpad]: (acc[p.launchpad] ?? 0) + 1 }), {}),
  );
  const stats = (id: string) => {
    const rows = flagRows.filter((r) => r.rule_id === id);
    const count = (t: boolean | null) => rows.filter((r) => (r.triggered === null ? null : Boolean(Number(r.triggered))) === t).reduce((s, r) => s + Number(r.n), 0);
    return { yes: count(true), no: count(false), unknown: count(null) };
  };

  const live = raises.filter((r) => r.status === "live" || r.status === "upcoming").length;

  return (
    <div>
      <BoreHead
        title="Overview"
        figure={
          <BoreTunnel
            slugs={[...raised].sort((a, b) => (b.raisedUsd ?? 0) - (a.raisedUsd ?? 0)).map((r) => r.slug)}
            caption={
              <>
                Biggest raises at the mouth · <b>{usd(totalRaised, { compact: true })}</b> in total
              </>
            }
          />
        }
        lede={`The whole market at once: ${n} projects, each run through ${RULE_ORDER.length} checks. Every number says how many projects it rests on.`}
      />

      <dl className={`grid gap-5 sm:grid-cols-2 ${live > 0 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
        <Stat label="Projects tracked" value={String(n)} sub={byPad.map(([k, v]) => `${k} ${v}`).join(" · ")} />
        <Stat label="Raised in total" value={usd(totalRaised, { compact: true })} sub={`${raised.length} of ${raises.length} recorded raises have a known amount${noRaise > 0 ? `; ${noRaise} of ${n} projects launched without one` : ""}`} />
        <Stat label="Trading on a DEX" value={`${withMarket} of ${n}`} sub="a pool was found" />
        {live > 0 && <Stat label="Raising now" value={String(live)} sub="live or upcoming" />}
      </dl>

      <p className="mt-20 flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <span><span className="flag-key flag-key-yes" aria-hidden /> Found (red for red flags)</span>
        <span><span className="flag-key flag-key-no" aria-hidden /> Checked, clear</span>
        <span><span className="flag-key flag-key-unknown" aria-hidden /> ? Unknown</span>
      </p>

      {/* Three layers by flag colour; inside each, checks run from the one that found the most projects down.
          The count only orders the rows: it is never summed into a score. */}
      {GROUPS.map(({ color, title, icon }, i) => {
        const checks = RULE_ORDER.filter((id) => RULES[id]?.color === color)
          .map((id) => ({ id, title: RULES[id]?.title ?? id, s: stats(id) }))
          .sort((a, b) => b.s.yes - a.s.yes);
        const top = checks[0];
        if (!top) return null;
        return (
          <section key={color} aria-labelledby={`flags-${color}`} className="stratum mt-16">
            <div className="stratum-head">
              <h2 id={`flags-${color}`} className="section-title">{title}</h2>
              <p className="stratum-reading">Layer {i + 1}</p>
              <p className="stratum-note">{checks.length} checks, most found first</p>
            </div>
            <div className="stratum-body">
              <p className="stratum-headline tabular">
                <span className={COLOR_CLS[color]} aria-hidden>{icon}</span> {top.s.yes} of {n}: {top.title}
              </p>
              <ul className="mt-6 divide-y divide-border border-y border-border">
                {checks.map(({ id, title: name, s }) => (
                  <li key={id} className="log-row grid gap-x-8 gap-y-2 py-4 md:grid-cols-[minmax(0,20rem)_1fr_7rem] md:items-center">
                    <span>
                      <span className={COLOR_CLS[color]} aria-hidden>{icon}</span> {name}
                    </span>
                    <span className="flag-bar" data-color={color} role="img" aria-label={`${s.yes} found, ${s.no} clear, ${s.unknown} unknown, of ${n}`}>
                      <span className="flag-key-yes" style={{ flexGrow: s.yes }} />
                      <span className="flag-key-no" style={{ flexGrow: s.no }} />
                      <span className="flag-key-unknown" style={{ flexGrow: s.unknown }} />
                    </span>
                    <span className="tabular text-sm text-muted md:text-right">
                      <span className="text-text">{s.yes}</span> found of {n}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        );
      })}
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="stat-tile">
      <dt className="text-sm font-semibold text-muted">{label}</dt>
      <dd className="stat-figure tabular mt-3">{value}</dd>
      <dd className="mt-2 text-sm text-muted">{sub}</dd>
    </div>
  );
}
