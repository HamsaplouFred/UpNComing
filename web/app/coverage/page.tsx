import type { Metadata } from "next";
import Link from "next/link";
import { BoreHead } from "@/components/BoreHead";
import { CATEGORY_LABEL, CoverageBars } from "@/components/ui";
import { listProjects } from "@/lib/data";
import { CATEGORIES } from "@/lib/types";

export const metadata: Metadata = {
  title: "Coverage",
  description: "How much we have checked for every project, and what is still unknown.",
  alternates: { canonical: "/coverage" },
};
export const revalidate = 2700; // 45 min: data jobs run hourly, and faster refresh drained Neon network transfer

export default async function CoveragePage() {
  const projects = await listProjects();
  const n = projects.length;
  const tally = CATEGORIES.map((c) => {
    const s = projects.map((p) => p.coverage?.scores[c] ?? null);
    return { c, two: s.filter((x) => x === 2).length, one: s.filter((x) => x === 1).length, zero: s.filter((x) => x === 0).length, unknown: s.filter((x) => x === null).length };
  });
  const gaps = [...projects].sort((a, b) => countUnknown(b) - countUnknown(a)).slice(0, 15);
  const unknownCells = tally.reduce((s, t) => s + t.unknown, 0);
  return (
    <div>
      <BoreHead
        title="Coverage"
        tunnel
        lede={<>How much evidence we found in each area, across all {n} projects. A dashed bar means not checked yet; it never counts as 0.</>}
        readings={[
          ["Projects", String(n)],
          ["Areas", String(CATEGORIES.length)],
          ["Not checked", `${unknownCells} of ${n * CATEGORIES.length}`],
        ]}
      />
      <section className="stratum" aria-labelledby="areas-h">
        <div className="stratum-head">
          <h2 id="areas-h" className="section-title">By area</h2>
          <p className="stratum-reading">evidence found, 0 to 2</p>
        </div>
        <div className="stratum-body">
          <p className="mb-6 flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <span><span className="flag-key flag-key-yes" aria-hidden /> 2 of 2</span>
            <span><span className="flag-key cov-one" aria-hidden /> 1 of 2</span>
            <span><span className="flag-key flag-key-no" aria-hidden /> 0 of 2</span>
            <span><span className="flag-key flag-key-unknown" aria-hidden /> ? Unknown</span>
          </p>
          <ul className="divide-y divide-border border-y border-border">
            {tally.map((t) => (
              <li key={t.c} className="log-row grid gap-x-8 gap-y-2 py-4 md:grid-cols-[8rem_1fr_minmax(14rem,auto)] md:items-center">
                <span className="font-medium">{CATEGORY_LABEL[t.c]}</span>
                <span
                  className="flag-bar"
                  role="img"
                  aria-label={`${CATEGORY_LABEL[t.c]}: ${t.two} at 2, ${t.one} at 1, ${t.zero} at 0, ${t.unknown} unknown, of ${n}`}
                >
                  <span className="flag-key-yes" style={{ flexGrow: t.two }} />
                  <span className="cov-one" style={{ flexGrow: t.one }} />
                  <span className="flag-key-no" style={{ flexGrow: t.zero }} />
                  <span className="flag-key-unknown" style={{ flexGrow: t.unknown }} />
                </span>
                <span className="tabular text-sm text-muted md:text-right">
                  2: <span className="text-text">{t.two}</span> · 1: <span className="text-text">{t.one}</span> · 0: <span className="text-text">{t.zero}</span> · ?:{" "}
                  <span className="text-grey">{t.unknown}</span> of {n}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>
      <section className="stratum" aria-labelledby="gaps-h">
        <div className="stratum-head">
          <h2 id="gaps-h" className="section-title">Biggest gaps</h2>
          <p className="stratum-reading">{gaps.length} of {n}</p>
          <p className="stratum-note">most unknown first</p>
        </div>
        <ul className="stratum-body divide-y divide-border">
          {gaps.map((p) => (
            <li key={p.slug} className="log-row flex flex-wrap items-center justify-between gap-3 py-3">
              <Link href={`/p/${p.slug}`} className="project-link">{p.name}</Link>
              <span className="flex items-center gap-4">
                <span className="tabular text-sm text-muted">{countUnknown(p)} of {CATEGORIES.length} unknown</span>
                <CoverageBars coverage={p.coverage} compact />
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function countUnknown(p: { coverage: { scores: Record<string, number | null> } | null }): number {
  return p.coverage ? Object.values(p.coverage.scores).filter((s) => s === null).length : CATEGORIES.length;
}
