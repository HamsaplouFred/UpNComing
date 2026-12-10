import type { Metadata } from "next";
import Link from "next/link";
import { BoreHead } from "@/components/BoreHead";
import { BoreTunnel } from "@/components/BoreTunnel";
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
    <li className="log-row changes-row thumb-row">
      <ProjectThumb slug={g.slug} name={g.name} ticker={g.ticker} />
      <div>
      <div className="changes-line">
        <Link href={`/p/${g.slug}`} className="project-link">
          {g.name}
        </Link>
        <span className="text-muted">{areas}</span>
        <span className="tabular text-sm">
          {changed > 0 && <span className="text-accent">{plural(changed, "change")}</span>}
          {changed > 0 && changed < g.rows.length && <span className="text-muted"> · </span>}
          {g.rows.length - changed > 0 && <span className="text-muted">{plural(g.rows.length - changed, "first record")}</span>}
        </span>
      </div>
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
  // The figure puts the projects with the most new facts at the mouth of the tunnel.
  const factsBySlug = rows.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.slug]: (acc[r.slug] ?? 0) + 1 }), {});
  const busiest = Object.keys(factsBySlug).sort((a, b) => (factsBySlug[b] ?? 0) - (factsBySlug[a] ?? 0));
  return (
    <div>
      <BoreHead
        title="What changed"
        figure={
          <BoreTunnel
            slugs={busiest}
            caption={
              <>
                Most new facts at the mouth · <b>{rows.length} facts</b> across {plural(projects, "project")}
              </>
            }
          />
        }
        lede={
          <>
            The newest {rows.length} facts we recorded, newest first. {changed} of {rows.length} changed a value we already had
            {changed < rows.length ? "; the rest are first records" : ""}. Telegram alerts for the projects you watch are not live yet.
          </>
        }
        readings={[
          ["Facts", String(rows.length)],
          ["Changed", `${changed} of ${rows.length}`],
          ["Projects", String(projects)],
          ["Latest", rows[0]?.at ? ago(rows[0].at, now) : "not recorded"],
        ]}
      />
      {days.map((d, i) => (
        <section key={d.day} id={`layer-${d.day}`} className="stratum layer-target" aria-labelledby={`day-${d.day}`}>
          <div className="stratum-head">
            <h2 id={`day-${d.day}`} className="section-title">
              {d.day === "unknown" ? "Date not recorded" : date(d.day)}
            </h2>
            <p className="stratum-reading">Layer {i + 1}</p>
            <p className="stratum-note">
              {plural(d.count, "fact")} · {plural(d.groups.length, "project")}
            </p>
          </div>
          <ul className="stratum-body divide-y divide-border">
            {d.groups.map((g) => (
              <ProjectChanges key={g.slug} g={g} now={now} />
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
