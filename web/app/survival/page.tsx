import type { Metadata } from "next";
import Link from "next/link";
import { BoreHead } from "@/components/BoreHead";
import { BoreStrata, type Stratum } from "@/components/BoreStrata";
import { listProjects } from "@/lib/data";
import { usd } from "@/lib/format";
import {
  AGES,
  CODE_QUIET_DAYS,
  ageBands,
  MIN_LIQUIDITY_USD,
  marketAlive,
  survival,
  type Tally,
} from "@/lib/survival";

export const metadata: Metadata = {
  title: "Raise survival",
  description:
    "Of the raises at least 7, 30 and 90 days old, how many still trade and still ship code, by launchpad.",
  alternates: { canonical: "/survival" },
};
export const revalidate = 2700; // same as /market: data jobs run hourly

const SIGNALS = [
  [
    "market",
    "Still trading",
    `a pool with at least ${usd(MIN_LIQUIDITY_USD, { compact: true })} liquidity`,
  ],
  [
    "code",
    "Still building",
    `a public code push in the last ${CODE_QUIET_DAYS} days`,
  ],
  ["both", "Both", "trading and building"],
] as const;
/** Below this many raises in a launchpad's oldest-reaching cohort, bars say less than a sentence does. */
const THIN = 3;

export default async function SurvivalPage() {
  const projects = await listProjects();
  const rows = survival(projects);
  const pads = [...new Set(rows.map((r) => r.launchpad))];
  // The core sample's layers use the same ages as the cohorts below: newest at the surface, oldest at the bottom.
  const strata: Stratum[] = ageBands(projects).map(({ label, projects: band }) => {
    const alive = band.filter((p) => marketAlive(p) === true).length;
    return { label, note: `${alive} of ${band.length} still trade`, screens: band.map((p) => ({ slug: p.slug, alive: marketAlive(p) })) };
  });

  return (
    <div>
      <BoreHead
        title="Raise survival"
        figure={
          <BoreStrata
            strata={strata}
            caption={
              <>
                <b>Lit</b> a pool of {usd(MIN_LIQUIDITY_USD, { compact: true })}+ · {projects.filter((p) => marketAlive(p) === true).length} of {projects.length} · dashed: not checked
              </>
            }
          />
        }
        lede="What happened after the raise. For every raise at least 7, 30 or 90 days old, how many still trade and still ship code today. Unknown is counted apart, never as alive."
        wide
        headline={{
          value: String(projects.filter((p) => marketAlive(p) === true).length),
          label: `of all ${projects.length} raises still trade today, with a pool of at least ${usd(MIN_LIQUIDITY_USD, { compact: true })}. The bars below count a raise only once it is old enough for each cohort.`,
        }}
        readings={[
          ["Projects", String(projects.length)],
          ["Cohorts", AGES.map((a) => `${a}d`).join(" · ")],
        ]}
      />

      <p className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <span>
          <span className="flag-key flag-key-yes" aria-hidden /> ✓ Alive
        </span>
        <span>
          <span className="flag-key flag-key-no" aria-hidden /> ✕ Not
        </span>
        <span>
          <span className="flag-key flag-key-unknown" aria-hidden /> ? Unknown
        </span>
      </p>
      {/* One layer per signal, launchpads inside: the eye compares launchpads on one question at a time. */}
      {SIGNALS.map(([key, label, def]) => (
        <section
          key={key}
          aria-labelledby={`signal-${key}`}
          className="stratum stratum-wide mt-16"
        >
          <div className="stratum-head">
            <h2 id={`signal-${key}`} className="section-title">
              {label}
            </h2>
            <p className="stratum-reading">{AGES.map((a) => `${a}d`).join(" · ")}</p>
            <p className="stratum-note">{def}</p>
          </div>
          <div className="stratum-body cohort-grid">
            {pads.map((pad) => {
              const padRows = rows.filter((r) => r.launchpad === pad);
              const thin = Math.max(...padRows.map((r) => r.both.total)) < THIN;
              return (
                <div key={pad} className="cohort-pad">
                  <h3 className="cohort-pad-name">{pad}</h3>
                  {thin ? (
                    <ThinPad rows={padRows} signal={key} />
                  ) : (
                    <ul className="cohort-rows">
                      {padRows.map((r) => (
                        <CohortBar key={r.age} age={r.age} t={r[key]} />
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}

      <p className="mt-16 text-sm text-muted">
        Cohorts use each raise&apos;s close date and the latest checks, so a
        raise in the 90-day row is also in the 7- and 30-day rows. Liquidity
        comes from DexScreener and code pushes from GitHub; each project page
        shows the source and when it was checked. A project with no pool counts
        as not trading; one with no public repo counts as unknown for code. See{" "}
        <Link href="/methodology" className="underline">
          how we check
        </Link>
        .
      </p>
    </div>
  );
}

/** Too few raises for bars: one sentence on the youngest cohort, which holds every raise old enough to count. */
function ThinPad({
  rows,
  signal,
}: {
  rows: { age: number; market: Tally; code: Tally; both: Tally }[];
  signal: "market" | "code" | "both";
}) {
  const r = rows[0];
  const t = r?.[signal];
  if (!r || !t || t.total === 0)
    return (
      <p className="mt-2 text-sm text-muted">No raises old enough to count yet.</p>
    );
  return (
    <p className="mt-2">
      {/* Leads with this layer's own reading, so the three layers never print the same sentence. */}
      <span className="tabular">
        {t.alive} of {t.total}
      </span>{" "}
      still {signal === "code" ? "building" : signal === "both" ? "trading and building" : "trading"}
      {t.unknown > 0 ? ` (${t.unknown} unknown)` : ""}, but {t.total === 1 ? "only one raise is" : `only ${t.total} raises are`}{" "}
      {r.age}+ days old, too few to draw bars.
    </p>
  );
}

function CohortBar({ age, t }: { age: number; t: Tally }) {
  const known = t.alive + t.dead;
  return (
    <li className="cohort-row">
      <span className="cohort-age tabular">{age}+ days</span>
      {t.total === 0 ? (
        <span className="text-sm text-muted">No raises this old yet</span>
      ) : (
        // One square per raise, like the core sample above: filled alive, grey not, dashed unknown.
        <span className="cohort-units" role="img" aria-label={`${t.alive} alive, ${t.dead} not, ${t.unknown} unknown, of ${t.total}`}>
          {Array.from({ length: t.alive }, (_, i) => <i key={`a${i}`} className="flag-key-yes" />)}
          {Array.from({ length: t.dead }, (_, i) => <i key={`d${i}`} className="flag-key-no" />)}
          {Array.from({ length: t.unknown }, (_, i) => <i key={`u${i}`} className="flag-key-unknown" />)}
        </span>
      )}
      <span className="cohort-tally tabular">
        <span className="text-text">{t.alive}</span> of {t.total} alive
        {t.unknown > 0 ? ` · ${t.unknown} unknown` : ""}
        {known > 0 && t.unknown > 0 ? ` (${t.alive} of ${known} known)` : ""}
      </span>
    </li>
  );
}
