import type { Metadata } from "next";
import { Fragment } from "react";
import { BoreHead } from "@/components/BoreHead";
import { DepthMark, markAt } from "@/components/DepthMark";
import { BoreTunnel } from "@/components/BoreTunnel";
import { LayerEnd } from "@/components/LayerEnd";
import { ago, count } from "@/lib/format";
import { listLeads, TOPIC_LABEL, type Lead } from "@/lib/radar";

export const metadata: Metadata = {
  title: "Radar",
  description: "Projects people are talking about on X that we don't track yet: upcoming raises, launches and claims, with the posts.",
  alternates: { canonical: "/radar" },
};
export const revalidate = 2700; // 45 min: data jobs run hourly, and faster refresh drained Neon network transfer

const TOP = 20; // the strongest leads; the rest wait behind "Show all" so the page isn't 13,000px long

function topicLine(topics: Record<string, number>): string {
  return Object.entries(topics)
    .sort((a, b) => b[1] - a[1])
    .map(([t, n]) => `${TOPIC_LABEL[t] ?? t} ${n}`)
    .join(" · ");
}

function LeadRow({ lead, now }: { lead: Lead; now: Date }) {
  const aka = lead.names.filter((n) => n.toLowerCase() !== lead.label.toLowerCase());
  return (
    <li className="screen-card radar-card">
      {/* An untracked lead has no capture, so its card leads with how loud it is; the sticker says why there's no screen. */}
      <p className="radar-loud tabular">
        <b>{count(lead.posts)}</b> {lead.posts === 1 ? "post" : "posts"}
        <span className="radar-sticker">? Not tracked yet</span>
      </p>
      <div className="screen-card-text">
        <h3 className="screen-card-name">{lead.label}</h3>
        <p className="screen-card-count tabular">
          from {count(lead.accounts)} {lead.accounts === 1 ? "account" : "accounts"}
          {lead.signals > 0 && <span className="text-accent"> · {count(lead.signals)} of {count(lead.posts)} include news</span>}
        </p>
        <p className="screen-card-meta">
          {topicLine(lead.topics)} · last seen {ago(lead.lastSeen, now)}
        </p>
        {/* Other projects the same posts name (collectors/leads.py), not aliases. */}
        {aka.length > 0 && <p className="screen-card-meta">Mentioned with {aka.join(", ")}</p>}
      <details className="changes-detail">
        <summary>
          Show {lead.examples.length === 1 ? "the post" : `${lead.examples.length} posts`}
          <span className="sr-only"> about {lead.label}</span>
        </summary>
        <ul>
          {lead.examples.map((p) => (
            <li key={p.url}>
              <span className="text-muted">{TOPIC_LABEL[p.topic ?? "other"] ?? p.topic}</span>
              <a href={p.url} target="_blank" rel="noopener noreferrer nofollow">
                @{p.author}
              </a>
              <span className="text-muted">{p.followers === null ? "followers unknown" : `${count(p.followers)} followers`}</span>
              <span>{p.note}</span>
            </li>
          ))}
        </ul>
      </details>
      </div>
    </li>
  );
}

export default async function RadarPage() {
  const now = new Date();
  const leads = await listLeads();
  const withNews = leads.filter((l) => l.signals > 0).length;
  const raises = leads.filter((l) => (l.topics.upcoming_raise ?? 0) + (l.topics.live_raise ?? 0) > 0).length;
  return (
    <div>
      <BoreHead
        title="Radar"
        mouth
        figure={
          <BoreTunnel
            tiles={leads.slice(0, 18).map(() => ({ slug: null, label: "?" }))}
            caption={
              <>
                <b>?</b> {leads.length} leads with no screen yet: not tracked, not checked
              </>
            }
          />
        }
        lede={
          <>
            Projects people are posting about on X that we don&apos;t track yet. These are what other people
            say, sorted by AI and not checked by us. A project shows here once 2 or more accounts post about it, or one post carries
            news such as a raise or launch date.
          </>
        }
        headline={{ value: String(leads.length), label: "projects talked about on X in the last 14 days" }}
        readings={[
          ["With news", `${withNews} of ${leads.length}`],
          ["Raise talk", `${raises} of ${leads.length}`],
          ["Updated", leads[0]?.updatedAt ? ago(leads[0].updatedAt, now) : "not yet"],
        ]}
      />
      <section className="stratum stratum-wide" aria-labelledby="leads">
        <div className="stratum-head">
          <h2 id="leads" className="section-title">
            Being talked about
          </h2>
          <p className="stratum-reading">Most news first</p>
          <p className="stratum-note">then most accounts</p>
        </div>
        {leads.length === 0 ? (
          <div className="stratum-body empty-dig">
            {/* eslint-disable-next-line @next/next/no-img-element -- static brand SVG */}
            <img src="/brand/dig-peek.svg" alt="" aria-hidden width={112} height={112} className="dig-peek" />
            <p className="text-sm text-muted">No leads yet. They appear after the first X scan.</p>
          </div>
        ) : (
          <div className="stratum-body">
            <ul className="screen-grid">
              {leads.slice(0, TOP).map((l, i) => (
                <Fragment key={l.key}>
                  {markAt(i) && <DepthMark at={i} of={leads.length} />}
                  <LeadRow lead={l} now={now} />
                </Fragment>
              ))}
            </ul>
            {leads.length > TOP && (
              <details className="radar-more">
                <summary className="btn-ghost">Show all {leads.length} leads</summary>
                <ul className="screen-grid">
                  {leads.slice(TOP).map((l, i) => (
                    <Fragment key={l.key}>
                      {markAt(TOP + i) && <DepthMark at={TOP + i} of={leads.length} />}
                      <LeadRow lead={l} now={now} />
                    </Fragment>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </section>
      {leads.length > 0 && <LayerEnd>That&apos;s every lead from the last 14 days.</LayerEnd>}
    </div>
  );
}
