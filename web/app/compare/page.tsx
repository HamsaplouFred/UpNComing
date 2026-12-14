import type { Metadata } from "next";
import Link from "next/link";
import { cache, Suspense } from "react";
import { BoreHead } from "@/components/BoreHead";
import { BoreTunnel } from "@/components/BoreTunnel";
import { CoverageBars, FlagCounts, Source, Unknown } from "@/components/ui";
import { getProject, listDepths, liquidityOf, projectOptions, runwayOf, type ProjectDetail } from "@/lib/data";
import { raised as raisedText, count, date, usd } from "@/lib/format";
import { RULES } from "@/lib/rules";

export const metadata: Metadata = {
  title: "Compare projects",
  description: "Compare the evidence behind up to three onchain startup raises side by side.",
  alternates: { canonical: "/compare" },
};

const MAX = 3;

function Column({ p, now, shared }: { p: ProjectDetail; now: Date; shared: Set<string> }) {
  const { liq, noPool } = liquidityOf(p.latest);
  const runway = runwayOf(p.latest);
  const holders = p.latest.get("market.holder_count");
  const dex = p.latest.get("market.dexscreener");
  const valuation = p.latest.get("market.valuation_usd");
  const fdv = dex?.value.fdv_usd ?? valuation?.value.value;
  const triggered = p.flags.filter((f) => f.color !== "info" && f.triggered === true);
  const red = triggered.filter((f) => f.color === "red").length;
  const green = triggered.filter((f) => f.color === "green").length;
  const unknown = p.flags.filter((f) => f.color !== "info" && f.triggered === null).length;
  const own = triggered.filter((f) => !shared.has(f.ruleId));
  return (
    <section aria-labelledby={`c-${p.slug}`} className="compare-col min-w-0">
      <h2 id={`c-${p.slug}`} className="section-title">
        <Link href={`/p/${p.slug}`} className="project-link">
          {p.name}
        </Link>{" "}
        {p.ticker && <span className="text-sm text-muted">${p.ticker}</span>}
      </h2>
      <p className="mb-3 text-xs text-muted">
        {p.launchpad.name} · launched {date(p.launchDate)}
      </p>
      <CoverageBars coverage={p.coverage} showReasons />
      <dl className="mt-4 space-y-1 text-sm">
        <div className="flex justify-between gap-2">
          <dt className="text-muted">Liquidity</dt>
          <dd className="tabular">
            {noPool ? "No pool" : liq.value !== null ? usd(liq.value, { compact: true }) : <Unknown />}
            <Source url={liq.sourceUrl} checkedAt={liq.checkedAt} now={now} />
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted">Valuation / raised</dt>
          <dd className="tabular">
            {fdv != null ? usd(Number(fdv), { compact: true }) : "Unknown"} / {raisedText(p.raised)}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted">Runway</dt>
          <dd className="tabular">
            {runway.value !== null ? `${runway.value} mo${runway.companyReported ? " (claim)" : ""}` : <Unknown />}
            <Source url={runway.sourceUrl} checkedAt={runway.checkedAt} now={now} />
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted">Holders</dt>
          <dd className="tabular">
            {holders ? count(Number(holders.value.value)) : <Unknown />}
            <Source url={holders?.sourceUrl} checkedAt={holders?.lastCheckedAt} now={now} />
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted">Flags</dt>
          <dd>
            <FlagCounts red={red} green={green} unknown={unknown} />
          </dd>
        </div>
      </dl>
      <h3 className="mt-4 mb-1 text-sm font-semibold">{shared.size > 0 ? "Its own flags" : "Triggered flags"}</h3>
      {own.length === 0 ? (
        <p className="text-sm text-muted">{triggered.length > 0 ? "Only the shared ones above." : "None."}</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {own.map((f) => (
            <li key={f.ruleId} className={f.color === "red" ? "text-red" : "text-green"}>
              <span aria-hidden="true">{f.color === "red" ? "✕ " : "✓ "}</span>
              <span className="sr-only">{f.color === "red" ? "Red flag: " : "Green flag: "}</span>
              {RULES[f.ruleId]?.title ?? f.ruleId}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// One read per request, shared by the figure, the counts and the columns (React cache dedupes it).
const loadCompare = cache(async (key: string) => {
  const picked = key ? key.split(",") : [];
  // Nothing picked: show the three newest raises, so the page is never empty.
  const sample = picked.length === 0;
  const slugs = sample ? (await listDepths()).slice(0, MAX).map((p) => p.slug) : picked; // already newest first
  const [options, ...projects] = await Promise.all([projectOptions(), ...slugs.map((s) => getProject(s))]);
  const found = projects.filter((p): p is ProjectDetail => p !== null);
  // Flags every compared project triggered are listed once above the columns instead of three times.
  const triggeredIds = (p: ProjectDetail) => p.flags.filter((f) => f.color !== "info" && f.triggered === true).map((f) => f.ruleId);
  const shared = new Set(
    found.length > 1 ? triggeredIds(found[0]!).filter((id) => found.every((p) => triggeredIds(p).includes(id))) : [],
  );
  return { slugs, options, found, shared };
});

async function CompareFigure({ k }: { k: string }) {
  const { found } = await loadCompare(k);
  return <BoreTunnel shape="facing" slugs={found.map((p) => p.slug)} caption={found.map((p) => p.name).join(" · ")} />;
}

async function Showing({ k }: { k: string }) {
  return `${(await loadCompare(k)).found.length} of ${MAX}`;
}

async function Choices({ k }: { k: string }) {
  return String((await loadCompare(k)).options.length);
}

/** The picker sits in the head, beside the facing screens, so the comparison itself starts on the first screen. */
async function Picker({ k }: { k: string }) {
  const { slugs, options } = await loadCompare(k);
  return (
    <form action="/compare" method="get" className="compare-form" id="compare-pick">
      {[0, 1, 2].map((i) => (
        <label key={i} className="flex flex-col gap-1 text-sm">
          <span className="text-muted">Project {i + 1}</span>
          <select name="p" aria-label={`Project ${i + 1}`} defaultValue={slugs[i] ?? ""} className="field">
            <option value="">None</option>
            {options.map((o) => (
              <option key={o.slug} value={o.slug}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
      ))}
      <button type="submit" className="btn self-end">
        Compare
      </button>
    </form>
  );
}

async function CompareBody({ k }: { k: string }) {
  const { slugs, found, shared } = await loadCompare(k);
  const now = new Date();
  return (
    <>
      <div className="compare-body">
      {found.length === 0 ? (
        <p className="text-sm text-muted">Choose projects above to compare them.</p>
      ) : (
        <>
        {found.length > 1 && (
          <p className="compare-swipe text-sm text-muted">Swipe sideways for the other {found.length - 1}: one project per screen.</p>
        )}
        {shared.size > 0 && (
          <section aria-labelledby="c-shared" className="compare-shared">
            <h2 id="c-shared" className="text-sm font-semibold">
              Same for all {found.length}
            </h2>
            <ul className="mt-1 flex flex-wrap gap-x-6 gap-y-1 text-sm">
              {[...shared].map((id) => {
                const red = RULES[id]?.color === "red";
                return (
                  <li key={id} className={red ? "text-red" : "text-green"}>
                    <span aria-hidden="true">{red ? "✕ " : "✓ "}</span>
                    <span className="sr-only">{red ? "Red flag: " : "Green flag: "}</span>
                    {RULES[id]?.title ?? id}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        <div className="compare-grid" style={{ "--cols": found.length } as React.CSSProperties}>
          {found.map((p) => (
            <Column key={p.slug} p={p} now={now} shared={shared} />
          ))}
        </div>
        </>
      )}
      </div>
      {slugs.length > found.length && <p className="text-sm text-red">Some projects in the link weren&apos;t found.</p>}
    </>
  );
}

export default async function ComparePage(props: PageProps<"/compare">) {
  const sp = await props.searchParams;
  const raw = Array.isArray(sp.p) ? sp.p.join(",") : (sp.p ?? "");
  const k = [...new Set(raw.split(",").map((s) => s.trim()).filter(Boolean))].slice(0, MAX).join(",");
  // The heading and intro paint at once; the projects stream in behind them.
  return (
    <div>
      <BoreHead
        title="Compare"
        figure={
          <Suspense fallback={<div className="bore-tunnel" aria-hidden />}>
            <CompareFigure k={k} />
          </Suspense>
        }
        lede={k ? "Up to three projects, their evidence side by side." : "Showing the three newest raises. Pick any three to put their evidence side by side."}
        readings={[
          ["Showing", <Suspense key="s" fallback="…"><Showing k={k} /></Suspense>],
          ["Choices", <Suspense key="c" fallback="…"><Choices k={k} /></Suspense>],
        ]}
      >
        <Suspense fallback={<div className="compare-form" aria-hidden />}>
          <Picker k={k} />
        </Suspense>
      </BoreHead>
      <Suspense fallback={<p className="min-h-[100svh] text-sm text-muted" role="status">Loading the projects…</p>}>
        <CompareBody k={k} />
      </Suspense>
    </div>
  );
}
