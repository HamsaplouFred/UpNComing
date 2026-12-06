import type { Metadata } from "next";
import { BoreHead } from "@/components/BoreHead";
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
        lede="The whole market at once. Every number says how many projects it rests on."
        readings={[
          ["Projects", String(n)],
          ["Raises", String(raises.length)],
          ["Checks", String(RULE_ORDER.length)],
        ]}
      />

      <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Projects tracked" value={String(n)} sub={byPad.map(([k, v]) => `${k} ${v}`).join(" · ")} />
        <Stat label="Raised in total" value={usd(totalRaised, { compact: true })} sub={`${raised.length} of ${raises.length} raises have a known amount`} />
        <Stat label="Trading on a DEX" value={`${withMarket} of ${n}`} sub="a pool was found" />
        <Stat label="Raising now" value={String(live)} sub={live === 0 ? "no launchpad feed yet" : "live or upcoming"} />
      </dl>

      <section aria-labelledby="flags-h" className="stratum mt-20">
        <div className="stratum-head">
        <h2 id="flags-h" className="section-title">What the checks found</h2>
        <p className="stratum-reading">found · clear · not checked</p>
        </div>
        <div className="stratum-body">
        <p className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <span><span className="flag-key flag-key-yes" aria-hidden /> Found</span>
          <span><span className="flag-key flag-key-no" aria-hidden /> Checked, clear</span>
          <span><span className="flag-key flag-key-unknown" aria-hidden /> ? Unknown</span>
        </p>
        <ul className="mt-6 divide-y divide-border border-y border-border">
          {RULE_ORDER.map((id) => {
            const r = RULES[id];
            const s = stats(id);
            const icon = r?.color === "green" ? "✓" : r?.color === "info" ? "•" : "✕";
            return (
              <li key={id} className="log-row grid gap-x-8 gap-y-2 py-4 md:grid-cols-[minmax(0,20rem)_1fr_7rem] md:items-center">
                <span>
                  <span className={r ? COLOR_CLS[r.color] : ""} aria-hidden>{icon}</span> {r?.title ?? id}
                </span>
                <span className="flag-bar" role="img" aria-label={`${s.yes} found, ${s.no} clear, ${s.unknown} unknown, of ${n}`}>
                  <span className="flag-key-yes" style={{ flexGrow: s.yes }} />
                  <span className="flag-key-no" style={{ flexGrow: s.no }} />
                  <span className="flag-key-unknown" style={{ flexGrow: s.unknown }} />
                </span>
                <span className="tabular text-sm text-muted md:text-right">
                  <span className="text-text">{s.yes}</span> found of {n}
                </span>
              </li>
            );
          })}
        </ul>
        </div>
      </section>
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
