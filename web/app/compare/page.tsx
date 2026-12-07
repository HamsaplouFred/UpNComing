import type { Metadata } from "next";
import Link from "next/link";
import { BoreHead } from "@/components/BoreHead";
import { CoverageBars, FlagCounts, Source, Unknown } from "@/components/ui";
import { getProject, listProjects, liquidityOf, projectOptions, rank, runwayOf, type ProjectDetail } from "@/lib/data";
import { raised as raisedText, count, date, usd } from "@/lib/format";
import { RULES } from "@/lib/rules";

export const metadata: Metadata = {
  title: "Compare projects",
  description: "Compare the evidence behind up to three onchain startup raises side by side.",
  alternates: { canonical: "/compare" },
};

const MAX = 3;

function Column({ p, now }: { p: ProjectDetail; now: Date }) {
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
      <h3 className="mt-4 mb-1 text-sm font-semibold">Triggered flags</h3>
      {triggered.length === 0 ? (
        <p className="text-sm text-muted">None.</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {triggered.map((f) => (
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

export default async function ComparePage(props: PageProps<"/compare">) {
  const sp = await props.searchParams;
  const raw = Array.isArray(sp.p) ? sp.p.join(",") : (sp.p ?? "");
  const picked = [...new Set(raw.split(",").map((s) => s.trim()).filter(Boolean))].slice(0, MAX);
  // Nothing picked: show the three newest raises, so the page is never empty.
  const sample = picked.length === 0;
  const slugs = sample ? rank(await listProjects()).slice(0, MAX).map((p) => p.slug) : picked;
  const [options, ...projects] = await Promise.all([projectOptions(), ...slugs.map((s) => getProject(s))]);
  const found = projects.filter((p): p is ProjectDetail => p !== null);
  const now = new Date();

  return (
    <div>
      <BoreHead
        title="Compare"
        tunnel={[...found.map((p) => p.slug), ...options.map((o) => o.slug)]}
        lede={sample ? "Showing the three newest raises. Pick any three to put their evidence side by side." : "Up to three projects, their evidence side by side."}
        readings={[
          ["Showing", `${found.length} of ${MAX}`],
          ["Choices", String(options.length)],
        ]}
      />
      <form action="/compare" method="get" className="compare-form">
        {[0, 1, 2].map((i) => (
          <label key={i} className="flex flex-col gap-1 text-sm">
            <span className="text-muted">Project {i + 1}</span>
            <select name="p" defaultValue={slugs[i] ?? ""} className="field">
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
      {found.length === 0 ? (
        <p className="text-sm text-muted">Choose projects above to compare them.</p>
      ) : (
        <>
        {found.length > 1 && (
          <p className="compare-swipe text-sm text-muted">Swipe sideways for the other {found.length - 1}: one project per screen.</p>
        )}
        <div className="compare-grid" style={{ "--cols": found.length } as React.CSSProperties}>
          {found.map((p) => (
            <Column key={p.slug} p={p} now={now} />
          ))}
        </div>
        </>
      )}
      {slugs.length > found.length && <p className="text-sm text-red">Some projects in the link weren&apos;t found.</p>}
    </div>
  );
}
