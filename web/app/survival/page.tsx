import type { Metadata } from "next";
import Link from "next/link";
import { BoreHead } from "@/components/BoreHead";
import { BoreTunnel } from "@/components/BoreTunnel";
import { listProjects } from "@/lib/data";
import { usd } from "@/lib/format";
import {
  AGES,
  CODE_QUIET_DAYS,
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

  return (
    <div>
      <BoreHead
        title="Raise survival"
        figure={
          <BoreTunnel
            tiles={projects.map((p) => ({ slug: p.slug, lit: marketAlive(p) === true }))}
            caption={
              <>
                <b>Lit</b> still trading · {projects.filter((p) => marketAlive(p) === true).length} of {projects.length}
              </>
            }
          />
        }
        lede="What happened after the raise. For every raise at least 7, 30 or 90 days old, how many still trade and still ship code today. Unknown is counted apart, never as alive."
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
      {SIGNALS.map(([key, label, def], i) => (
        <section
          key={key}
          aria-labelledby={`signal-${key}`}
          className="stratum mt-16"
        >
          <div className="stratum-head">
            <h2 id={`signal-${key}`} className="section-title">
              {label}
            </h2>
            <p className="stratum-reading">Layer {i + 1}</p>
            <p className="stratum-note">{def}</p>
          </div>
          <div className="stratum-body">
            {pads.map((pad) => {
              const padRows = rows.filter((r) => r.launchpad === pad);
              const thin = Math.max(...padRows.map((r) => r.both.total)) < THIN;
              return (
                <div key={pad} className="mt-8 first:mt-0">
                  <h3 className="text-sm font-semibold text-muted">{pad}</h3>
                  {thin ? (
                    <ThinPad rows={padRows} signal={key} />
                  ) : (
                    <ul className="mt-2 divide-y divide-border border-y border-border">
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
    <li className="log-row grid gap-x-8 gap-y-2 py-3 md:grid-cols-[8rem_1fr_12rem] md:items-center">
      <span className="tabular">{age}+ days old</span>
      {t.total === 0 ? (
        <span className="text-sm text-muted">No raises this old yet</span>
      ) : (
        <span
          className="flag-bar"
          role="img"
          aria-label={`${t.alive} alive, ${t.dead} not, ${t.unknown} unknown, of ${t.total}`}
        >
          <span className="flag-key-yes" style={{ flexGrow: t.alive }} />
          <span className="flag-key-no" style={{ flexGrow: t.dead }} />
          <span className="flag-key-unknown" style={{ flexGrow: t.unknown }} />
        </span>
      )}
      <span className="tabular text-sm text-muted md:text-right">
        <span className="text-text">{t.alive}</span> of {t.total} alive
        {t.unknown > 0 ? ` · ${t.unknown} unknown` : ""}
        {known > 0 && t.unknown > 0 ? ` (${t.alive} of ${known} known)` : ""}
      </span>
    </li>
  );
}
