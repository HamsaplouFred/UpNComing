import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BoreHead } from "@/components/BoreHead";
import { TrackRecord } from "@/components/TrackRecord";
import { Card, Source, Unknown } from "@/components/ui";
import { githubWork, QUIET_DAYS, stateOf } from "@/lib/earlierWork";
import { ago, count, date, shortAddress, usd } from "@/lib/format";
import { getPerson, type PersonDetail } from "@/lib/people";
import { TOPIC_LABEL } from "@/lib/radar";
import type { EvidenceItem } from "@/lib/types";

export const revalidate = 2700; // 45 min: data jobs run hourly, and faster refresh drained Neon network transfer

export async function generateStaticParams(): Promise<{ key: string }[]> {
  return [];
}

export async function generateMetadata(props: PageProps<"/people/[key]">): Promise<Metadata> {
  const p = await getPerson((await props.params).key);
  if (!p) return { title: "Person not found" };
  return {
    title: `${p.name}: track record`,
    description: `${p.name} is named on ${p.projects.length} tracked raise${p.projects.length === 1 ? "" : "s"}. GitHub, X and every raise, with sources.`,
    alternates: { canonical: `/people/${p.key}` },
  };
}

const VERDICT: Record<string, { icon: string; label: string }> = {
  confirmed: { icon: "✓", label: "Confirmed by an independent record" },
  repeated: { icon: "•", label: "Repeated elsewhere, but from the person" },
  not_found: { icon: "?", label: "Searched, no independent record found" },
  contradicted: { icon: "✕", label: "Contradicted by a record" },
};

const byPrefix = (p: PersonDetail, prefix: string): EvidenceItem[] => [...p.latest.values()].filter((i) => i.key.startsWith(prefix));
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

const STATE_LABEL = { active: "active", quiet: `quiet (no push in ${QUIET_DAYS}+ days)`, unknown: "no push date" } as const;

/** The GitHub organisations they publicly belong to, each with its newest push. */
function Orgs({ p, now }: { p: PersonDetail; now: Date }) {
  if (!p.github) return null;
  const w = githubWork(p.latest, p.github, [], now);
  if (!w.orgsItem) return <p className="text-muted"><Unknown>Organisations not checked yet</Unknown></p>;
  if (w.orgs.length === 0) return <p className="text-muted">Belongs to no public GitHub organisations.<Source url={w.orgsItem.sourceUrl} checkedAt={w.orgsItem.lastCheckedAt} now={now} /></p>;
  return (
    <>
      <h3 className="font-semibold">Organisations they belong to ({w.orgs.length})</h3>
      <ul className="space-y-1">
        {w.orgs.map((o) => (
          <li key={o.name}>
            <a href={o.url} target="_blank" rel="noopener noreferrer nofollow" className="font-mono">
              {o.name}
            </a>
            <span className="text-muted"> · last push {date(o.lastPush)} · {STATE_LABEL[o.state]}</span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">
        Public memberships only; quiet means no public push in {QUIET_DAYS} days, not that the work stopped.
        <Source url={w.orgsItem.sourceUrl} checkedAt={w.orgsItem.lastCheckedAt} now={now} />
      </p>
    </>
  );
}

function GitHubHistory({ p, now }: { p: PersonDetail; now: Date }) {
  const acct = byPrefix(p, "team.github_account:")[0];
  const repos = byPrefix(p, "team.github_top_repos:")[0];
  const commits = byPrefix(p, "team.commits_to_project:");
  if (!acct) return <p className="text-sm">{p.github ? <Unknown>Not checked yet</Unknown> : "No GitHub account was published for this person."}</p>;
  if (acct.value.exists === false) return <p className="text-sm">GitHub account {p.github} no longer exists. <Source url={acct.sourceUrl} checkedAt={acct.lastCheckedAt} now={now} /></p>;
  const v = acct.value;
  const says = [str(v.company) && `works at ${str(v.company)}`, str(v.bio), str(v.location)].filter(Boolean);
  const top = (repos?.value.repos ?? []) as { name: string; stars: number; created_at: string | null; pushed_at: string | null }[];
  return (
    <div className="space-y-3 text-sm">
      <p>
        Account <span className="font-mono">{String(v.login)}</span> since {date(str(v.created_at))}, {count(Number(v.public_repos ?? 0))} public repos
        {v.followers != null && `, ${count(Number(v.followers))} followers`}.
        <Source url={acct.sourceUrl} checkedAt={acct.lastCheckedAt} now={now} />
      </p>
      {says.length > 0 && (
        <p>
          <span className="text-muted">They say on GitHub (claim, not checked): </span>
          {says.join(" · ")}
        </p>
      )}
      {repos && top.length === 0 && <p className="text-muted">No public repos of their own (forks only, or none).</p>}
      {top.length > 0 && (
        <>
          <h3 className="font-semibold">Their own repos, most starred</h3>
          <ul className="space-y-1">
            {top.map((r) => (
              <li key={r.name}>
                <a href={`https://github.com/${r.name}`} target="_blank" rel="noopener noreferrer nofollow" className="font-mono">
                  {r.name}
                </a>
                <span className="text-muted">
                  {" "}
                  · ★ {count(r.stars)} · started {date(r.created_at)} · last push {date(r.pushed_at)} · {STATE_LABEL[stateOf(r.pushed_at, now)]}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <Orgs p={p} now={now} />
      {commits.map((c) => (
        <p key={c.key} className="text-muted">
          {c.value.in_any === true
            ? `Commits to the project's repos: ${(c.value.repos as { repo: string; contributions: number }[]).map((r) => `${r.repo} (${r.contributions})`).join(", ")}`
            : c.value.in_any === false
              ? `Not among the contributors of ${String(c.value.checked_repos)} project repos checked.`
              : "Contributions to the project not determined."}
          <Source url={c.sourceUrl} checkedAt={c.lastCheckedAt} now={now} />
        </p>
      ))}
    </div>
  );
}

function Background({ p, now }: { p: PersonDetail; now: Date }) {
  const filed = byPrefix(p, "team.prior_experience:");
  const checks = byPrefix(p, "team.claim_check:");
  return (
    <div className="space-y-2 text-sm">
      {p.anonymous && (
        <p>
          <span className="font-medium">Goes by the pseudonym &ldquo;{p.name}&rdquo; and is staying anonymous.</span> No real name is published in
          any source we read. We show the name they use and never try to identify them.
        </p>
      )}
      {filed.length === 0 && checks.length === 0 ? (
        <p>
          <Unknown>No background filed</Unknown> No project or launchpad page we read describes this person&apos;s earlier work.
        </p>
      ) : (
        filed.map((f) => (
          <p key={f.key}>
            <span className="text-muted">What the project filed (claim): </span>
            {String(f.value.text)}
            <Source url={f.sourceUrl} checkedAt={f.lastCheckedAt} now={now} />
          </p>
        ))
      )}
      {checks.length > 0 && (
        <>
          <h3 className="mt-3 font-semibold">
            Our checks of those claims ({checks.filter((c) => c.value.verdict === "confirmed").length} of {checks.length} confirmed)
          </h3>
          <ul className="space-y-2">
            {checks.map((c) => {
              const v = VERDICT[String(c.value.verdict)] ?? { icon: "?", label: String(c.value.verdict) };
              return (
                <li key={c.key}>
                  <span aria-hidden="true">{v.icon} </span>
                  <span className="font-medium">{v.label}:</span> {String(c.value.claim)}.{" "}
                  <span className="text-muted">{String(c.value.note)}</span>
                  <Source url={c.sourceUrl} checkedAt={c.lastCheckedAt} now={now} />
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

function DeployerHistory({ p, now }: { p: PersonDetail; now: Date }) {
  return (
    <div className="space-y-3 text-sm">
      {p.sharedDeployers.length > 0 && (
        <p>
          Listed under the same name on {p.projects.length} raises whose tokens came from the same deployer wallet (
          {p.sharedDeployers.map((d) => (
            <a key={d} href={`https://explorer.solana.com/address/${d}`} target="_blank" rel="noopener noreferrer nofollow" className="font-mono">
              {shortAddress(d)}
            </a>
          ))}
          ), so we show them as one team.
        </p>
      )}
      {p.deployerRecords.length === 0 ? (
        <p>
          <Unknown>Not checked yet</Unknown> We haven&apos;t read the deployer wallet of {p.projects.length === 1 ? "this raise" : "these raises"} onchain.
        </p>
      ) : (
        p.deployerRecords.map((r) => {
          const dead = r.others.filter((o) => o.poolFound === false).length;
          return (
            <div key={r.slug}>
              <p>
                {r.projectName}&apos;s deployer{" "}
                <a href={`https://explorer.solana.com/address/${r.deployer}`} target="_blank" rel="noopener noreferrer nofollow" className="font-mono">
                  {shortAddress(r.deployer)}
                </a>{" "}
                created {r.others.length === 0 ? "no other tokens" : `${r.others.length} other token${r.others.length === 1 ? "" : "s"}`} in the {count(r.scanned)}{" "}
                transactions we read{r.capped ? " (its history is longer; we read the newest)" : ""}
                {r.others.length > 0 && `; ${dead} of ${r.others.length} have no trading pool now`}.
                <Source url={r.sourceUrl} checkedAt={r.checkedAt} now={now} />
              </p>
              {r.others.length > 0 && (
                <ul className="mt-1 space-y-1">
                  {r.others.map((o) => (
                    <li key={o.mint}>
                      <a href={`https://dexscreener.com/solana/${o.mint}`} target="_blank" rel="noopener noreferrer nofollow" className="font-mono">
                        {shortAddress(o.mint)}
                      </a>
                      <span className="text-muted">
                        {" "}
                        · {o.poolFound === null ? "market not checked" : o.poolFound ? `trading, ${o.liquidityUsd === null ? "liquidity unknown" : `${usd(o.liquidityUsd, { compact: true })} liquidity`}` : "no pool"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}

function XHistory({ p, now }: { p: PersonDetail; now: Date }) {
  const acct = byPrefix(p, "team.x_account:")[0];
  return (
    <div className="space-y-3 text-sm">
      {!p.xHandle ? (
        <p>No X account was published for this person.</p>
      ) : acct ? (
        <p>
          @{String(acct.value.handle)}: {count(Number(acct.value.followers))} followers, joined {date(str(acct.value.created_at))}.
          <Source url={acct.sourceUrl} checkedAt={acct.lastCheckedAt} now={now} />
          {str(acct.value.bio) && (
            <span className="block">
              <span className="text-muted">Bio (claim, not checked): </span>
              {str(acct.value.bio)}
            </span>
          )}
        </p>
      ) : (
        <p>
          <a href={`https://x.com/${p.xHandle}`} target="_blank" rel="noopener noreferrer nofollow">@{p.xHandle}</a> <Unknown>Account not checked yet</Unknown>
        </p>
      )}
      {p.posts.length > 0 && (
        <>
          <h3 className="font-semibold">Their recent posts ({p.posts.length}, what they say, not checked)</h3>
          <ul className="space-y-2">
            {p.posts.map((x) => (
              <li key={x.url}>
                {x.topic && <span className="mr-1 rounded border border-border px-1 text-xs text-muted">{TOPIC_LABEL[x.topic] ?? x.topic}</span>}
                {x.text.length > 280 ? `${x.text.slice(0, 277)}…` : x.text}{" "}
                <a href={x.url} target="_blank" rel="noopener noreferrer nofollow" className="text-muted">
                  {ago(x.postedAt, now)}
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

export default async function PersonPage(props: PageProps<"/people/[key]">) {
  const p = await getPerson((await props.params).key);
  if (!p) notFound();
  const now = new Date();
  const links = [
    p.xHandle && { label: `@${p.xHandle}`, href: `https://x.com/${p.xHandle}` },
    p.github && { label: `GitHub ${p.github}`, href: `https://github.com/${p.github}` },
    p.linkedin && { label: "LinkedIn", href: p.linkedin },
  ].filter((l): l is { label: string; href: string } => Boolean(l));
  return (
    <article>
      <BoreHead
        title={p.anonymous ? `${p.name} (pseudonym)` : p.name}
        lede={
          <>
            Named as team on {p.projects.length} tracked raise{p.projects.length === 1 ? "" : "s"}. Only links a project or launchpad
            published; we never try to identify pseudonymous founders.{" "}
            {links.map((l) => (
              <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer nofollow" className="mr-3">
                {l.label}
              </a>
            ))}
          </>
        }
        readings={[
          ["Raises", String(p.projects.length)],
          ["Still active", `${p.projects.filter((x) => x.status === "active").length} of ${p.projects.length}`],
          ["Posts stored", String(p.posts.length)],
        ]}
      />
      <Card title="Raises" id="raises">
        <TrackRecord projects={p.projects} />
        <p className="mt-3 text-xs text-muted">
          Where each listing came from:{" "}
          {p.projects.map((x) => (
            <Source key={x.slug} url={x.sourceUrl} />
          ))}
        </p>
      </Card>
      <Card title="Background" id="background">
        <Background p={p} now={now} />
      </Card>
      <Card title="Earlier tokens" id="tokens">
        <DeployerHistory p={p} now={now} />
      </Card>
      <Card title="Code" id="code">
        <GitHubHistory p={p} now={now} />
      </Card>
      <Card title="X" id="x">
        <XHistory p={p} now={now} />
      </Card>
    </article>
  );
}
