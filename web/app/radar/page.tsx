import type { Metadata } from "next";
import { BoreHead } from "@/components/BoreHead";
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
    <li className="log-row changes-row radar-row">
      <div className="changes-line">
        <span className="font-semibold">
          {lead.label}
          {aka.length > 0 && <span className="font-normal text-muted"> ({aka.join(", ")})</span>}
        </span>
        <span className="text-muted">{topicLine(lead.topics)}</span>
        <span className="tabular text-sm">
          {count(lead.posts)} {lead.posts === 1 ? "post" : "posts"} from {count(lead.accounts)} {lead.accounts === 1 ? "account" : "accounts"}
          {lead.signals > 0 && <span className="text-accent"> · {count(lead.signals)} of {count(lead.posts)} carry news</span>}
          <span className="text-muted"> · last seen {ago(lead.lastSeen, now)}</span>
        </span>
      </div>
      <details className="changes-detail">
        <summary>Show {lead.examples.length === 1 ? "the post" : `${lead.examples.length} posts`}</summary>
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
            Projects people are posting about on X that we don&apos;t track yet, from the last 14 days. These are what other people
            say, sorted by AI and not checked by us. A project shows here once 2 or more accounts post about it, or one post carries
            news such as a raise or launch date.
          </>
        }
        readings={[
          ["Leads", String(leads.length)],
          ["With news", `${withNews} of ${leads.length}`],
          ["Raise talk", `${raises} of ${leads.length}`],
          ["Updated", leads[0]?.updatedAt ? ago(leads[0].updatedAt, now) : "not yet"],
        ]}
      />
      <section className="stratum" aria-labelledby="leads">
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
            <ul className="divide-y divide-border">
              {leads.slice(0, TOP).map((l) => (
                <LeadRow key={l.key} lead={l} now={now} />
              ))}
            </ul>
            {leads.length > TOP && (
              <details className="radar-more">
                <summary className="btn-ghost">Show all {leads.length} leads</summary>
                <ul className="divide-y divide-border">
                  {leads.slice(TOP).map((l) => (
                    <LeadRow key={l.key} lead={l} now={now} />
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
