import type { Metadata } from "next";
import Link from "next/link";
import { Fragment } from "react";
import sites from "@/public/shots/sites.json";
import { BoreHead } from "@/components/BoreHead";
import { BoreTunnel } from "@/components/BoreTunnel";
import { DepthMark, markAt } from "@/components/DepthMark";
import { DepthRail } from "@/components/DepthRail";
import { LayerEnd } from "@/components/LayerEnd";
import { ProjectThumb } from "@/components/ProjectThumb";
import { Source } from "@/components/ui";
import { groupChanges, recentChanges, type ChangeGroup as Group } from "@/lib/changes";
import { ago, date, factName } from "@/lib/format";

export const metadata: Metadata = {
  title: "What changed",
  description: "The newest facts we recorded or saw change, across every tracked project.",
  alternates: { canonical: "/changes" },
};
export const revalidate = 2700; // 45 min: data jobs run hourly, and faster refresh drained Neon network transfer

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function ProjectChanges({ g, now }: { g: Group; now: Date }) {
  const changed = g.rows.filter((r) => r.changed).length;
  const areas = [...new Set(g.rows.map((r) => r.category))].join(", ");
  return (
    <li className="screen-card">
      <ProjectThumb slug={g.slug} name={g.name} ticker={g.ticker} />
      <div className="screen-card-text">
        {/* No prefetch: a wall of ~13 cards in view would render 13 project pages at once. */}
        <Link href={`/p/${g.slug}`} className="screen-card-name" prefetch={false}>
          {g.name}
        </Link>
        <p className="screen-card-count tabular">
          {changed > 0 && <span className="text-accent">{plural(changed, "change")}</span>}
          {changed > 0 && changed < g.rows.length && <span className="text-muted"> · </span>}
          {g.rows.length - changed > 0 && <span className="text-muted">{plural(g.rows.length - changed, "first record")}</span>}
        </p>
        <p className="screen-card-meta">{areas}</p>
      <details className="changes-detail">
        <summary>Show the {plural(g.rows.length, "fact")}</summary>
        <ul>
          {g.rows.map((r) => (
            <li key={r.id}>
              <span className={r.changed ? "text-accent" : "text-muted"}>{r.changed ? "Changed" : "First record"}</span>
              <a href={`/p/${r.slug}#ev-${r.id}`} className="inline-block min-w-6 text-text">
                {factName(r.key)}
              </a>
              <span className="text-muted">{r.kind}</span>
              <Source url={r.sourceUrl} checkedAt={r.at} now={now} />
            </li>
          ))}
        </ul>
      </details>
      </div>
    </li>
  );
}

export default async function ChangesPage() {
  const now = new Date();
  const rows = await recentChanges();
  const changed = rows.filter((r) => r.changed).length;
  const days = groupChanges(rows);
  const projects = new Set(rows.map((r) => r.slug)).size;
  // The wall lights every project with new facts, busiest first, then the quiet ones dimmed.
  const factsBySlug = rows.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.slug]: (acc[r.slug] ?? 0) + 1 }), {});
  const busiest = Object.keys(factsBySlug).sort((a, b) => (factsBySlug[b] ?? 0) - (factsBySlug[a] ?? 0));
  const quiet = sites.map((s) => s.slug).filter((slug) => !factsBySlug[slug]);
  return (
    <div>
      <BoreHead
        title="What changed"
        figure={
          <BoreTunnel
            shape="wall"
            tiles={[...busiest.map((slug) => ({ slug, lit: true })), ...quiet.map((slug) => ({ slug, lit: false }))]}
            caption={
              <>
                <b>Lit</b> got new facts, busiest first · {rows.length} facts across {plural(projects, "project")}
              </>
            }
          />
        }
        lede={
          <>
            The newest {rows.length} facts we recorded, newest first{changed < rows.length ? "; the rest are first records" : ""}.
            Telegram alerts for the projects you watch are not live yet.
          </>
        }
        wide
        headline={{
          value: String(projects),
          label: `${projects === 1 ? "project has" : "projects have"} new facts: ${rows.length} in all, ${changed === rows.length ? "every one" : `${changed} of them`} updating something we had already recorded`,
        }}
        readings={[
          ["Facts", String(rows.length)],
          ["Latest", rows[0]?.at ? ago(rows[0].at, now) : "not recorded"],
        ]}
      />
      {days.map((d) => (
        <section key={d.day} id={`layer-${d.day}`} className="stratum stratum-wide layer-target" aria-labelledby={`day-${d.day}`}>
          <div className="stratum-head">
            <h2 id={`day-${d.day}`} className="section-title">
              {d.day === "unknown" ? "Date not recorded" : date(d.day)}
            </h2>
            <p className="stratum-reading">{plural(d.count, "fact")}</p>
            <p className="stratum-note">across {plural(d.groups.length, "project")}</p>
          </div>
          <ul className="stratum-body screen-grid">
            {d.groups.map((g, i) => (
              <Fragment key={g.slug}>
                {markAt(i) && <DepthMark at={i} of={d.groups.length} />}
                <ProjectChanges g={g} now={now} />
              </Fragment>
            ))}
          </ul>
        </section>
      ))}
      <DepthRail
        label="Jump to a day"
        layers={days.map((d) => {
          const when = d.day === "unknown" ? "No date" : date(d.day);
          return { id: `layer-${d.day}`, chip: when, label: `${when}, ${plural(d.count, "fact")}` };
        })}
      />
      <LayerEnd>That&apos;s the newest {rows.length} facts.</LayerEnd>
    </div>
  );
}
