"use client";

import Link from "next/link";
import { useMemo } from "react";
import type { ChangeRow } from "@/lib/changes";
import { ago } from "@/lib/format";
import type { ProjectSummaryRow } from "@/lib/types";
import { ProjectsTable } from "./ProjectsTable";
import { WatchButton } from "./WatchButton";
import { useWatchlist } from "./watchlist";

/** The projects starred in this browser, and what changed on them. The list lives only in this browser. */
export function WatchlistView({ rows, changes, nowIso }: { rows: ProjectSummaryRow[]; changes: ChangeRow[]; nowIso: string }) {
  const [list] = useWatchlist();
  const now = useMemo(() => new Date(nowIso), [nowIso]);
  const watched = rows.filter((r) => list.includes(r.slug));
  const recent = changes.filter((c) => list.includes(c.slug) && c.changed);

  if (watched.length === 0)
    return (
      <section className="stratum watch-empty" aria-labelledby="watch-start">
        <div className="stratum-head">
          {/* eslint-disable-next-line @next/next/no-img-element -- static brand SVG */}
          <img src="/brand/dig-peek.svg" alt="" aria-hidden width={128} height={128} />
          <h2 id="watch-start" className="section-title">
            Nothing watched yet
          </h2>
          <p className="stratum-note">
            Press ☆ on any project in <Link href="/discover">Discover</Link> or on its page, or start with one of the newest raises.
          </p>
        </div>
        <ul className="stratum-body watch-start">
          {rows.slice(0, 3).map((r) => (
            <li key={r.slug}>
              <Link href={`/p/${r.slug}`} className="project-link text-lg font-semibold">
                {r.name}
              </Link>
              <span className="text-sm text-muted">{r.ticker ? `$${r.ticker} · ${r.launchpad}` : r.launchpad}</span>
              <WatchButton slug={r.slug} name={r.name} withLabel />
            </li>
          ))}
        </ul>
      </section>
    );

  return (
    <>
      <section className="stratum" aria-labelledby="watched-changes">
        <div className="stratum-head">
          <h2 id="watched-changes" className="section-title">
            What changed
          </h2>
          <p className="stratum-reading">
            {recent.length} change{recent.length === 1 ? "" : "s"}
          </p>
          <p className="stratum-note">across {watched.length} watched</p>
        </div>
        {recent.length === 0 ? (
          <p className="stratum-body text-sm text-muted">No values changed on your watched projects in the newest facts we recorded.</p>
        ) : (
          <ul className="stratum-body space-y-1 text-sm">
            {recent.map((c) => (
              <li key={c.id}>
                <Link href={`/p/${c.slug}`} className="project-link">
                  {c.name}
                </Link>{" "}
                <a href={`/p/${c.slug}#ev-${c.id}`} className="font-mono">
                  {c.key}
                </a>
                <span className="text-muted"> · {c.category} · {ago(c.at, now)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="stratum" aria-labelledby="watched-projects">
        <div className="stratum-head">
          <h2 id="watched-projects" className="section-title">
            Watched projects
          </h2>
          <p className="stratum-reading">{watched.length} of {rows.length} tracked</p>
        </div>
        <ProjectsTable rows={watched} nowIso={nowIso} />
      </section>
    </>
  );
}
