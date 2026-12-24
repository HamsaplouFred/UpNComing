import { ViewTransition } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CommitChart, RunwayChart } from "@/components/LazyCharts";
import { Card, CoverageBars, FlagCounts, FlagList, Source, Unknown } from "@/components/ui";
import { NameStatus } from "@/components/NameStatus";
import { TrackRecord } from "@/components/TrackRecord";
import { WatchButton } from "@/components/WatchButton";
import { governanceOf, governanceText } from "@/lib/governance";
import { AskProject } from "@/components/AskProject";
import { ResearchBrief } from "@/components/Brief";
import { OpenEvidence } from "@/components/OpenEvidence";
import { ResearchNotes } from "@/components/ResearchNotes";
import { getProject, listDepths, liquidityOf, runwayOf, type EvidenceItem, type ProjectDetail } from "@/lib/data";
import { deployerTokens, githubWork, stateCounts, type Work } from "@/lib/earlierWork";
import { raised as raisedText, ago, count, date, host, monthYear, postText, shortAddress, usd } from "@/lib/format";
import { listPeople, otherProjectsOf, type PersonProject } from "@/lib/people";
import { BuyNote, BuyPanel } from "@/components/BuyPanel";
import { TOPIC_LABEL } from "@/lib/radar";
import { shareOnXUrl } from "@/lib/share";
import sites from "@/public/shots/sites.json";
import shots from "@/public/tiles/manifest.json";

const HAS_SHOT = new Set<string>(shots);
const HI_RES = new Set<string>(sites.map((s) => s.slug));

export const revalidate = 2700; // 45 min: data jobs run hourly, and faster refresh drained Neon network transfer

// Pages render on first visit and are then cached for 5 minutes (ISR), with no database needed at
// build time.
export async function generateStaticParams(): Promise<{ slug: string }[]> {
  return [];
}

export async function generateMetadata(props: PageProps<"/p/[slug]">): Promise<Metadata> {
  const { slug } = await props.params;
  const p = await getProject(slug);
  if (!p) return { title: "Project not found" };
  const ticker = p.ticker ? ` ($${p.ticker})` : "";
  const red = p.flags.filter((f) => f.color === "red" && f.triggered === true).length;
  const description = `${p.name}${ticker}${p.launchpad.slug === "independent" ? "" : ` on ${p.launchpad.name}`}: evidence coverage, ${red} red flag${red === 1 ? "" : "s"}, team, code, token and treasury, with a source for every fact.`;
  return {
    title: `${p.name}${ticker} evidence`,
    description,
    alternates: { canonical: `/p/${p.slug}` },
    openGraph: {
      title: `${p.name}${ticker} evidence`,
      description,
      type: "article",
      // The image comes from ./opengraph-image.tsx (the project's flags).
    },
  };
}

// --- helpers --------------------------------------------------------------------------------

const v = (i: EvidenceItem | undefined, k: string): unknown => i?.value[k];

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-3 border-b border-border py-1.5 text-sm last:border-0">
      <dt className="text-muted">{label}</dt>
      <dd className="tabular text-right">{children}</dd>
    </div>
  );
}

function Ev({ item, children, now }: { item: EvidenceItem | undefined; children: React.ReactNode; now: Date }) {
  if (!item) return <Unknown />;
  return (
    <>
      {children}
      {item.kind === "claim" && <span className="ml-1 rounded border border-border px-1 text-xs text-muted">claim</span>}
      <Source url={item.sourceUrl} checkedAt={item.lastCheckedAt} now={now} />
    </>
  );
}

function weekOf(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - d.getUTCDay()); // GitHub weeks start on Sunday
  return d.toISOString().slice(0, 10);
}

function jsonPreview(value: Record<string, unknown>): string {
  const s = JSON.stringify(value);
  return s.length > 160 ? `${s.slice(0, 157)}…` : s;
}

// --- sections -------------------------------------------------------------------------------

type Depth = { at: number; of: number; when: string | null };

function Header({ p, now, share, shot, depth }: { p: ProjectDetail; now: Date; share: string; shot: React.ReactNode; depth: Depth | null }) {
  const links = [
    p.websiteUrl && { href: p.websiteUrl, label: host(p.websiteUrl) },
    p.appUrl && { href: p.appUrl, label: "App" },
    p.docsUrl && { href: p.docsUrl, label: "Docs" },
    p.xHandle && { href: `https://x.com/${p.xHandle}`, label: `@${p.xHandle}` },
    p.launchpad.url && { href: p.launchpad.url, label: `${p.launchpad.name} page` },
  ].filter(Boolean) as { href: string; label: string }[];
  const lastChecked = p.evidence.map((e) => e.lastCheckedAt ?? "").sort().at(-1);
  const rule = p.latest.get("product.category"); // absent when an editor set the category
  const tradable = p.mint && !liquidityOf(p.latest).noPool;
  // A MetaDAO or Star raise with no pool yet is bought on the launchpad, not here.
  const raiseUrl = ["metadao", "star"].includes(p.launchpad.slug) ? p.launchpad.url : null;
  return (
    <header className="project-hero">
      <div>
        <p className="flex items-center gap-2 text-sm text-muted">
          <Link href="/discover" className="go">
            <span>Discover</span>
          </Link>
          <span aria-hidden>/</span> {p.launchpad.name}
          {/* Where this raise sits in the tunnel, the same reading as the home time chip; it opens Discover at this raise. */}
          {depth && (
            <Link
              href={`/discover#raise-${p.slug}`}
              className="depth-badge no-underline"
            >
              {depth.when ?? "Date not recorded"} · {depth.at} of {depth.of}
              <span className="sr-only"> raises: find it in Discover</span>
            </Link>
          )}
        </p>
        <h1 className="page-title project-title mt-5" data-long={p.name.length > 14 || undefined}>{p.name}</h1>
        {p.ticker && <p className="mt-3 font-mono text-lg text-accent">${p.ticker}</p>}
        <p className="mt-5 text-muted">
          {p.category === "utility" ? "Utility" : "Other"}
          {rule && (
            <>
              {" "}
              <a href={`#ev-${rule.id}`} title={ruleWhy(rule)} className="text-sm">
                (why)
              </a>
            </>
          )}{" "}
          · launched {date(p.launchDate)} · checked {ago(lastChecked, now)}
        </p>
        <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          {links.map((l) => (
            <li key={l.href}>
              <a href={l.href} target="_blank" rel="noopener noreferrer nofollow" className="go">
                <span>{l.label}</span>
              </a>
            </li>
          ))}
          {p.mint && (
            <li className="flex items-center gap-1">
              <span className="text-muted">Mint</span>
              <a href={`https://explorer.solana.com/address/${p.mint}`} target="_blank" rel="noopener noreferrer nofollow" className="go font-mono" title={p.mint}>
                <span>{shortAddress(p.mint)}</span>
              </a>
            </li>
          )}
        </ul>
        <div className="mt-8 flex flex-wrap items-center gap-4">
          <WatchButton slug={p.slug} name={p.name} withLabel />
          <a href={share} target="_blank" rel="noopener noreferrer" className="btn-ghost">
            <span>Share on X</span>
          </a>
          {tradable && p.mint && <BuyPanel mint={p.mint} ticker={p.ticker} />}
          {!tradable && raiseUrl && (
            <a href={raiseUrl} target="_blank" rel="noopener noreferrer nofollow" className="btn-ghost">
              <span>Go to the raise on {p.launchpad.name}</span>
            </a>
          )}
        </div>
        {tradable && <BuyNote name={p.name} />}
      </div>
      {shot}
    </header>
  );
}

/** Four facts first, so the page can be read in five seconds. Unknown stays Unknown, never 0. */
function Glance({ p, red, green, unknown }: { p: ProjectDetail; red: number; green: number; unknown: number }) {
  const { liq, noPool } = liquidityOf(p.latest);
  const runway = runwayOf(p.latest);
  const facts: { label: string; value: React.ReactNode; sub?: string }[] = [
    { label: "Raised", value: p.raised !== null ? raisedText(p.raised) : <Unknown /> },
    { label: "Liquidity", value: noPool ? "No pool" : liq.value !== null ? usd(liq.value, { compact: true }) : <Unknown /> },
    {
      label: "Runway",
      value: runway.value !== null ? `${runway.value} mo` : <Unknown />,
      sub: runway.value !== null && runway.companyReported ? "company-reported" : undefined,
    },
    {
      label: "Flags",
      value: (
        <span className="stat-flags">
          <span className="text-red">✕ {red}</span> <span className="text-green">✓ {green}</span> <span className="text-grey">? {unknown}</span>
        </span>
      ),
      sub: `${red} red, ${green} green, ${unknown} unknown`,
    },
  ];
  return (
    <dl className="project-glance">
      {facts.map((f) => (
        <div key={f.label} className="border-t border-line-strong pt-4">
          <dt className="text-sm text-muted">{f.label}</dt>
          <dd className="stat-figure tabular mt-3">{f.value}</dd>
          {f.sub && <dd className="mt-1 text-sm text-muted">{f.sub}</dd>}
        </div>
      ))}
    </dl>
  );
}

const SECTIONS = [
  ["brief", "Brief"],
  ["ask", "Ask"],
  ["coverage", "Coverage"],
  ["flags", "Flags"],
  ["team", "Team"],
  ["build", "Build"],
  ["product", "Product"],
  ["social", "Social"],
  ["token", "Token"],
  ["treasury", "Treasury"],
  ["evidence", "Evidence"],
  ["notes", "Notes"],
] as const;

/** The utility rule's reasons (collectors/category.py), for the header's "why" link. */
function ruleWhy(i: EvidenceItem): string {
  const list = (k: string) => ((i.value[k] ?? []) as string[]).join(", ") || "not shown";
  return `Utility means something people can use and something built, both checked. Usable: ${list("usable")}. Built: ${list("built")}.`;
}

function workLabel(w: Work): string {
  return w.state === "active" ? `active, pushed ${date(w.lastPush)}` : w.state === "quiet" ? `quiet since ${date(w.lastPush)}` : "no push date";
}

/** What a founder built before: own repos and organisations outside this project, active or quiet. */
function EarlierWork({ p, login, now }: { p: ProjectDetail; login: string; now: Date }) {
  const own = [...p.repos.map((r) => r.owner), ...[...p.latest.keys()].filter((k) => k.startsWith("code.github_owner:")).map((k) => k.split(":")[1]!)];
  const w = githubWork(p.latest, login, own, now);
  if (!w.reposItem && !w.orgsItem) return null;
  const src = w.orgsItem ?? w.reposItem!;
  return (
    <p className="text-xs">
      <span className="text-muted">Earlier work on GitHub: </span>
      {w.reposItem ? (w.repos.length ? `${w.repos.length} own repo${w.repos.length === 1 ? "" : "s"} outside this project (${stateCounts(w.repos)})` : "no own repos outside this project") : <Unknown>repos not checked</Unknown>}
      {w.orgsItem &&
        (w.orgs.length ? (
          <>
            {"; member of "}
            {w.orgs.map((o, i) => (
              <span key={o.name}>
                {i > 0 && ", "}
                <a href={o.url} target="_blank" rel="noopener noreferrer nofollow">
                  {o.name}
                </a>{" "}
                <span className="text-muted">({workLabel(o)})</span>
              </span>
            ))}
          </>
        ) : (
          "; no public organisations outside this project"
        ))}
      <Source url={src.sourceUrl} checkedAt={src.lastCheckedAt} now={now} />
    </p>
  );
}

/** Other tokens this project's deployer wallet created, read onchain. */
function EarlierTokens({ p, now }: { p: ProjectDetail; now: Date }) {
  const d = deployerTokens(p.latest);
  if (!d) {
    return p.mint ? (
      <p className="mt-3 text-sm">
        <span className="text-muted">Earlier tokens from the deployer wallet: </span>
        <Unknown>Not checked yet</Unknown>
      </p>
    ) : null;
  }
  const dead = d.tokens.filter((t) => t.poolFound === false).length;
  const unchecked = d.tokens.filter((t) => t.poolFound === null).length;
  return (
    <p className="mt-3 text-sm">
      <span className="text-muted">Earlier tokens from the deployer wallet: </span>
      {d.tokens.length === 0
        ? `none in the ${count(d.scanned)} transactions read`
        : `${d.tokens.length} other token${d.tokens.length === 1 ? "" : "s"} in the ${count(d.scanned)} transactions read; ${dead} of ${d.tokens.length} have no trading pool now${unchecked ? ` (${unchecked} not checked)` : ""}`}
      {d.capped && " (its history is longer; we read the newest)"}.
      <Source url={d.item.sourceUrl} checkedAt={d.item.lastCheckedAt} now={now} />
    </p>
  );
}

/** Every profile slot is always shown: a missing one says so, so "not found" never reads as "doesn't exist". */
function personLinks(m: ProjectDetail["people"][number]): { label: string; href: string | null; title: string }[] {
  return [
    { label: "X", href: m.xHandle ? `https://x.com/${m.xHandle}` : null, title: m.xHandle ? `@${m.xHandle} on X` : "No X account published" },
    { label: "LinkedIn", href: m.linkedin ?? null, title: m.linkedin ? `${m.name} on LinkedIn` : "No LinkedIn published" },
    { label: "GitHub", href: m.github ? `https://github.com/${m.github}` : null, title: m.github ? `${m.github} on GitHub` : "No GitHub published" },
  ];
}

function Team({ p, now, others }: { p: ProjectDetail; now: Date; others: Map<number, { key: string; others: PersonProject[] }> }) {
  const accounts = new Map(
    [...p.latest.values()].filter((i) => i.key.startsWith("team.github_account:")).map((i) => [String(i.value.login ?? "").toLowerCase(), i]),
  );
  return (
    <Card title="Team" id="team">
      {p.people.length === 0 ? (
        <p className="text-sm text-muted">No team members are named in public sources we checked.</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {p.people.map((m) => {
            const acct = m.github ? accounts.get(m.github.toLowerCase()) : undefined;
            const commits = m.github ? p.latest.get(`team.commits_to_project:${m.github}`) : undefined;
            const xAcct = m.xHandle ? [...p.latest.values()].find((i) => i.key.toLowerCase() === `team.x_account:${m.xHandle!.toLowerCase()}`) : undefined;
            const record = others.get(m.id);
            return (
              <li key={m.name}>
                {record ? (
                  <Link href={`/people/${record.key}`} className="inline-block py-[3px] font-medium">
                    {m.name}
                  </Link>
                ) : (
                  <span className="font-medium">{m.name}</span>
                )}{" "}
                <span className="text-muted">({m.role})</span>
                <NameStatus name={m.name} anonymous={m.anonymous} />
                <Source url={m.sourceUrl} />
                <span className="person-links">
                  {personLinks(m).map((l) =>
                    l.href ? (
                      <a key={l.label} href={l.href} className="person-link" target="_blank" rel="noopener noreferrer nofollow" title={l.title}>
                        {l.label} <span aria-hidden>↗</span>
                      </a>
                    ) : (
                      <span key={l.label} className="person-link is-missing" title={l.title}>
                        {l.label} <span aria-hidden>?</span>
                        <span className="sr-only">not found</span>
                      </span>
                    ),
                  )}
                </span>
                {acct && (
                  <p className="text-xs text-muted">
                    GitHub {String(acct.value.login)} since {date(String(acct.value.created_at ?? ""))}
                    {commits && <>; {commits.value.in_any === true ? "commits to the project's repos" : commits.value.in_any === false ? "not among the project's contributors" : "contributions not determined"}</>}
                    <Source url={acct.sourceUrl} checkedAt={acct.lastCheckedAt} now={now} />
                  </p>
                )}
                {p.latest.get(`team.prior_experience:${m.id}`) && (
                  <p className="text-xs">
                    <span className="text-muted">Background the project filed (claim, not checked): </span>
                    {String(p.latest.get(`team.prior_experience:${m.id}`)!.value.text)}
                    <Source url={p.latest.get(`team.prior_experience:${m.id}`)!.sourceUrl} />
                  </p>
                )}
                {(() => {
                  const checks = [...p.latest.values()].filter((i) => i.key.startsWith(`team.claim_check:${m.id}:`));
                  if (checks.length === 0) return null;
                  const ok = checks.filter((c) => c.value.verdict === "confirmed").length;
                  return (
                    <p className="text-xs text-muted">
                      We checked {checks.length} of their claims: {ok} confirmed by an independent record.{" "}
                      {record ? <Link href={`/people/${record.key}#background`}>See the checks</Link> : null}
                    </p>
                  );
                })()}
                {m.github && <EarlierWork p={p} login={m.github} now={now} />}
                {xAcct && (
                  <p className="text-xs text-muted">
                    X @{String(xAcct.value.handle)} since {date(String(xAcct.value.created_at ?? ""))}, {count(Number(xAcct.value.followers))} followers
                    <Source url={xAcct.sourceUrl} checkedAt={xAcct.lastCheckedAt} now={now} />
                  </p>
                )}
                {record && record.others.length > 0 && (
                  <div className="mt-1 text-xs">
                    <span className="text-muted">Also on {record.others.length} other tracked raise{record.others.length === 1 ? "" : "s"}:</span>
                    <TrackRecord projects={record.others} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <EarlierTokens p={p} now={now} />
      <p className="mt-4 text-xs text-muted">A profile marked ? is one we have not found a link for yet. Founders marked as a pseudonym go by a handle and are staying anonymous: we show the name they use and never try to identify them.</p>
    </Card>
  );
}

function Build({ p, now }: { p: ProjectDetail; now: Date }) {
  const repoItems = [...p.latest.values()].filter((i) => i.key.startsWith("code.repo:") && i.value.exists);
  const summary = p.latest.get("code.summary");
  const weeks = new Map<string, number>();
  for (const a of p.activity) weeks.set(a.weekStart, (weeks.get(a.weekStart) ?? 0) + a.commits);
  const chart = [...weeks.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([week, commits]) => ({ week, commits }));
  const launchWeek = p.launchDate ? weekOf(p.launchDate) : null;
  return (
    <Card title="Build" id="build">
      {repoItems.length === 0 && !summary ? (
        <p className="text-sm text-muted">No public code checked yet.</p>
      ) : (
        <div className="space-y-3">
          {repoItems.map((r) => {
            const name = String(r.value.full_name);
            const contrib = p.latest.get(`code.contributors:${name}`);
            const since = p.latest.get(`code.commits_since_launch:${name}`);
            const rel = p.latest.get(`code.releases:${name}`);
            return (
              <div key={r.key} className="rounded-lg border border-border p-2">
                <p className="mb-1 text-sm">
                  <a href={r.sourceUrl} target="_blank" rel="noopener noreferrer nofollow" className="inline-block py-[3px] font-mono">
                    {name}
                  </a>
                  {Boolean(r.value.fork) && <span className="ml-2 text-xs text-red">fork of {String(r.value.parent ?? "another repo")}</span>}
                </p>
                <dl>
                <Fact label="Created / last push">
                  {date(String(r.value.created_at ?? ""))} / {date(String(r.value.pushed_at ?? ""))}
                  <Source url={r.sourceUrl} checkedAt={r.lastCheckedAt} now={now} />
                </Fact>
                <Fact label="Contributors">
                  <Ev item={contrib} now={now}>{count(Number(v(contrib, "count")))}</Ev>
                </Fact>
                <Fact label="Commits since launch">
                  <Ev item={since} now={now}>{count(Number(v(since, "count")))}</Ev>
                </Fact>
                <Fact label="Releases (recent)">
                  <Ev item={rel} now={now}>{count(Number(v(rel, "recent_count")))}</Ev>
                </Fact>
                </dl>
              </div>
            );
          })}
          {summary && (
            <p className="text-sm">
              Research pass: {String(summary.value.text)}
              <Source url={summary.sourceUrl} checkedAt={summary.lastCheckedAt} now={now} />
            </p>
          )}
          {chart.length > 0 && <CommitChart data={chart} launchWeek={launchWeek && weeks.has(launchWeek) ? launchWeek : null} />}
        </div>
      )}
    </Card>
  );
}

function Product({ p, now }: { p: ProjectDetail; now: Date }) {
  const sites = [...p.latest.values()].filter((i) => i.key.startsWith("product.site:"));
  const apps = [...p.latest.values()].filter((i) => i.key.startsWith("traction.app_store:"));
  const tvl = [...p.latest.values()].filter((i) => i.key.startsWith("traction.defillama_tvl:"));
  const traction = p.latest.get("traction.summary");
  const domain = p.latest.get("product.domain");
  return (
    <Card title="Product" id="product">
      <dl>
        {domain && (
          <Fact label="Domain registered">
            <Ev item={domain} now={now}>
              {domain.value.rdap_lookup === "failed" ? <Unknown>Lookup failed</Unknown> : `${String(domain.value.domain)}, ${date(String(domain.value.registered ?? "") || null)}`}
            </Ev>
          </Fact>
        )}
        {sites.map((s) => (
          <Fact key={s.key} label={s.key.split(":")[1] === "website" ? "Website" : s.key.split(":")[1] ?? "Site"}>
            <Ev item={s} now={now}>
              {s.value.up ? (s.value.placeholder ? "Placeholder page" : "Loads") : `Doesn't load (${s.value.status ? `error ${String(s.value.status)}` : String(s.value.error ?? "no response")})`}
            </Ev>
          </Fact>
        ))}
        {apps.map((a) => (
          <Fact key={a.key} label="App Store">
            <Ev item={a} now={now}>
              {a.value.found ? `${String(a.value.name)} v${String(a.value.version)}, updated ${date(String(a.value.current_version_released ?? ""))}` : "Not found"}
            </Ev>
          </Fact>
        ))}
        {tvl.map((t) => (
          <Fact key={t.key} label="TVL (DefiLlama)">
            <Ev item={t} now={now}>
              {usd(Number(t.value.tvl_usd))}
              {t.value.change_30d_pct !== null && t.value.change_30d_pct !== undefined && ` (${Number(t.value.change_30d_pct) > 0 ? "+" : ""}${String(t.value.change_30d_pct)}% in 30 days)`}
            </Ev>
          </Fact>
        ))}
      </dl>
      {traction && (
        <p className="mt-2 text-sm">
          {traction.kind === "claim" ? "Reported (claim): " : "Research pass: "}
          {String(traction.value.text)}
          <Source url={traction.sourceUrl} checkedAt={traction.lastCheckedAt} now={now} />
        </p>
      )}
      {sites.length + apps.length + tvl.length === 0 && !traction && <p className="text-sm text-muted">No product or usage evidence checked yet.</p>}
    </Card>
  );
}

const SENTIMENT: [string, string][] = [["positive", "+ positive"], ["negative", "− negative"], ["mixed", "± mixed"], ["neutral", "• neutral"]];

function Social({ p, now }: { p: ProjectDetail; now: Date }) {
  const profile = p.latest.get("social.x_profile");
  const chatter = p.latest.get("social.x_chatter");
  const press = [...p.latest.values()].filter((i) => i.key.startsWith("press.mention:"));
  const c = chatter?.value as
    | { posts: number; accounts: number; engagement: number; views: number; from_new_accounts: number; from_automated_accounts: number; window_days: number;
        sentiment: Record<string, number>; sentiment_labelled: number; top_posts: { url: string; author: string; followers: number | null; text: string }[];
        topics?: Record<string, number>; signals?: { url: string; author: string; followers: number | null; topic: string; note: string; posted_at: string }[] }
    | undefined;
  return (
    <Card title="Social" id="social">
      <dl>
        <Fact label="X account">
          <Ev item={profile} now={now}>
            {profile && `@${String(profile.value.handle)}: ${count(Number(profile.value.followers))} followers, joined ${date(String(profile.value.created_at ?? ""))}`}
          </Ev>
        </Fact>
        <Fact label={`Posts about it on X, last ${c?.window_days ?? 7} days`}>
          <Ev item={chatter} now={now}>{c && `${count(c.posts)} posts from ${count(c.accounts)} accounts, ${count(c.engagement)} likes, reposts and replies`}</Ev>
        </Fact>
        {c && c.posts > 0 && (
          <>
            <Fact label="From accounts under 90 days old">{`${count(c.from_new_accounts)} of ${count(c.posts)} posts`}</Fact>
            <Fact label="From accounts X marks as automated">{`${count(c.from_automated_accounts)} of ${count(c.posts)} posts`}</Fact>
            <Fact label="What they say">
              {c.sentiment_labelled === 0 ? <Unknown>Not labelled yet</Unknown> : `${SENTIMENT.map(([k, l]) => `${c.sentiment[k] ?? 0} ${l}`).join(" · ")} (of ${count(c.sentiment_labelled)} labelled)`}
            </Fact>
          </>
        )}
      </dl>
      {c?.signals && c.signals.length > 0 && (
        <>
          <h3 className="mt-4 text-sm font-semibold">Signals: news people are posting (sorted by AI, not checked)</h3>
          <ul className="mt-1 space-y-2 text-sm">
            {c.signals.map((s) => (
              <li key={s.url}>
                <span className="mr-1 rounded border border-border px-1 text-xs text-muted">{TOPIC_LABEL[s.topic] ?? s.topic}</span>
                {s.note}{" "}
                <a href={s.url} target="_blank" rel="noopener noreferrer nofollow">@{s.author}</a>
                <span className="text-muted"> · {ago(s.posted_at, now)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {c && c.top_posts.length > 0 && (
        <>
          <h3 className="mt-4 text-sm font-semibold">Most engaged posts (what others say, not checked)</h3>
          <ul className="mt-1 space-y-2 text-sm">
            {c.top_posts.map((t) => (
              <li key={t.url}>
                <a href={t.url} target="_blank" rel="noopener noreferrer nofollow">@{t.author}</a>
                <span className="text-muted"> ({t.followers === null ? "followers unknown" : `${count(t.followers)} followers`})</span>: {postText(t.text)}
              </li>
            ))}
          </ul>
        </>
      )}
      {press.length > 0 && (
        <>
          <h3 className="mt-4 text-sm font-semibold">In the news ({press.length})</h3>
          <ul className="mt-1 space-y-1 text-sm">
            {press.map((m) => (
              <li key={m.key}>
                <a href={m.sourceUrl ?? "#"} target="_blank" rel="noopener noreferrer nofollow">{String(m.value.title ?? m.sourceUrl)}</a>
                <span className="text-muted"> · {String(m.value.outlet ?? "")} · {date(String(m.value.published ?? "").slice(0, 10) || null)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

function Token({ p, now }: { p: ProjectDetail; now: Date }) {
  const mint = p.latest.get("token.mint");
  const note = p.latest.get("token.authorities_note");
  const holders = p.latest.get("token.top_holders");
  const count_ = p.latest.get("market.holder_count");
  const dex = p.latest.get("market.dexscreener");
  const { liq, noPool } = liquidityOf(p.latest);
  const valuation = p.latest.get("market.valuation_usd");
  const dao = p.latest.get("treasury.futarchy_dao");
  const stated = p.latest.get("token.stated_uses");
  const uses = (v(stated, "uses") as string[] | undefined) ?? [];
  const quotes = (v(stated, "quotes") as Record<string, string[]> | undefined) ?? {};
  type Holder = { owner: string | null; pct: number; label: string | null };
  const top = (v(holders, "top") as Holder[] | undefined) ?? [];
  const authority = (k: "mint_authority" | "freeze_authority") => {
    const a = v(mint, k) as { address: string | null; label: string | null; is_pda: boolean | null } | undefined;
    if (!a) return null;
    if (!a.address) return "Revoked";
    return `${shortAddress(a.address)}${a.label ? ` (${a.label})` : a.is_pda ? " (program-controlled, unlabelled)" : " (unlabelled)"}`;
  };
  return (
    <Card title="Token" id="token">
      <dl>
        <Fact label="Mint authority">
          {mint ? <Ev item={mint} now={now}>{authority("mint_authority")}</Ev> : note ? <Ev item={note} now={now}>{note.value.mint_authority === "revoked" ? "Revoked" : note.value.mint_authority === "present" ? "Present" : "Unknown"}{note.value.mint_authority_label ? ` (${String(note.value.mint_authority_label)})` : ""}</Ev> : <Unknown />}
        </Fact>
        <Fact label="Freeze authority">
          {mint ? <Ev item={mint} now={now}>{authority("freeze_authority")}</Ev> : note ? <Ev item={note} now={now}>{note.value.freeze_authority_off ? "Revoked" : "Unknown"}</Ev> : <Unknown />}
        </Fact>
        <Fact label="Liquidity">
          {noPool ? <>No DEX pool found<Source url={liq.sourceUrl} checkedAt={liq.checkedAt} now={now} /></> : liq.value !== null ? <>{usd(liq.value)}<Source url={liq.sourceUrl} checkedAt={liq.checkedAt} now={now} /></> : <Unknown />}
        </Fact>
        <Fact label="FDV">
          {dex && v(dex, "fdv_usd") != null ? <Ev item={dex} now={now}>{usd(Number(v(dex, "fdv_usd")))}</Ev> : valuation ? <Ev item={valuation} now={now}>{usd(Number(v(valuation, "value")))} (valuation, research pass)</Ev> : <Unknown />}
        </Fact>
        <Fact label="Governance">
          {v(dao, "found") === true ? <Ev item={dao} now={now}>Holders decide treasury proposals by trading on them</Ev> : v(dao, "found") === false ? <Ev item={dao} now={now}>No futarchy treasury</Ev> : <Unknown />}
        </Fact>
        <Fact label="Uses the site states">
          {/* 150 words = SITE_TEXT_MIN_WORDS in collectors/flags/rules.py: below it the site wasn't really read */}
          {stated && (uses.length || Number(v(stated, "words")) >= 150) ? <Ev item={stated} now={now}>{uses.length ? uses.join(", ") : `None found on ${String(v(stated, "pages_read"))} page(s) read`}</Ev> : <Unknown />}
        </Fact>
        <Fact label="Amount raised">{p.raised !== null ? usd(p.raised) : <Unknown />}</Fact>
        <Fact label="Holders">
          <Ev item={count_} now={now}>{count(Number(v(count_, "value")))}{v(count_, "at_least") ? "+" : ""}</Ev>
        </Fact>
        <Fact label="Top 10 holders (wallets only)">
          <Ev item={holders} now={now}>{String(v(holders, "top10_pct_wallets_only") ?? "")}% <span className="text-muted">({String(v(holders, "top10_pct_raw") ?? "")}% including pools and treasuries)</span></Ev>
        </Fact>
      </dl>
      {uses.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer">What the site says the token is for</summary>
          <ul className="mt-1 space-y-0.5 pl-5">
            {uses.flatMap((u) => (quotes[u] ?? []).map((q, i) => <li key={`${u}-${i}`}><span className="text-muted">{u}:</span> “{q}”</li>))}
          </ul>
        </details>
      )}
      {top.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer">Largest holders, labelled</summary>
          <ol className="mt-1 list-decimal space-y-0.5 pl-5">
            {top.map((h, i) => (
              <li key={i} className="tabular">
                {h.pct}% · <span className="font-mono">{shortAddress(h.owner)}</span> · {h.label ?? "wallet"}
              </li>
            ))}
          </ol>
        </details>
      )}
    </Card>
  );
}

function Treasury({ p, now }: { p: ProjectDetail; now: Date }) {
  const runway = runwayOf(p.latest);
  const raised = p.latest.get("treasury.raised_usd");
  const points = p.treasurySnapshots
    .filter((s) => s.runway_months !== null && s.runway_months !== undefined)
    .map((s) => ({
      date: (s.ts ?? "").slice(0, 10),
      reported: s.runway_is_company_reported === 1 || s.runway_is_company_reported === true ? Number(s.runway_months) : null,
      computed: s.runway_is_company_reported === 1 || s.runway_is_company_reported === true ? null : Number(s.runway_months),
    }));
  const proposalEv = [...p.latest.values()].filter((i) => i.key.startsWith("treasury.proposal:"));
  const governance = governanceOf(p.latest);
  return (
    <Card title="Treasury" id="treasury">
      <dl>
        <Fact label="Runway">
          {runway.value !== null ? (
            <>
              {runway.value} months {runway.companyReported && <span className="rounded border border-border px-1 text-xs text-muted">claim: company-reported</span>}
              <Source url={runway.sourceUrl} checkedAt={runway.checkedAt} now={now} />
            </>
          ) : (
            <Unknown />
          )}
        </Fact>
        <Fact label="Raised">
          <Ev item={raised} now={now}>{raisedText(Number(v(raised, "value")))}</Ev>
        </Fact>
      </dl>
      {points.length > 1 && <RunwayChart data={points} />}
      <h3 className="mt-3 mb-1 text-sm font-semibold">Decisions</h3>
      <p className="text-sm">
        {governance.state === "unknown" ? <Unknown>{governanceText(governance)}</Unknown> : governanceText(governance)}
        {governance.state !== "unknown" && <Source url={governance.sourceUrl} checkedAt={governance.checkedAt} now={now} />}
      </p>
      {proposalEv.length > 0 && (
        <ol className="mt-1 space-y-1 text-sm">
          {/* shortcut: the 1970 check hides drafts stored before the collector stored null for "not queued"; drop it once every futarchy row has been re-collected. */}
          {proposalEv.map((e) => (
            <li key={e.key}>
              <span className="font-medium">{String(e.value.title)}</span> ({String(e.value.outcome ?? "outcome unknown")}
              {e.value.decided_at ? `, ${date(String(e.value.decided_at))}` : e.value.enqueued_at && !String(e.value.enqueued_at).startsWith("1970") ? `, opened ${date(String(e.value.enqueued_at))}` : ""})
              {e.value.description ? <span className="text-muted">. {String(e.value.description)}</span> : null}
              <Source url={e.sourceUrl} checkedAt={e.lastCheckedAt} now={now} />
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function RawEvidence({ p, now }: { p: ProjectDetail; now: Date }) {
  const rows = [...p.evidence].reverse();
  return (
    <Card title="Evidence" id="evidence" aside={<span className="text-muted">{rows.length} items</span>}>
      <details className="evidence-fold">
        <summary className="cursor-pointer text-muted hover:text-text">Show every item, newest first</summary>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <caption className="sr-only">Every evidence item, newest first</caption>
          <thead className="text-muted">
            <tr>
              <th scope="col" className="py-1 pr-2">#</th>
              <th scope="col" className="py-1 pr-2">Type</th>
              <th scope="col" className="py-1 pr-2">Key</th>
              <th scope="col" className="py-1 pr-2">Value</th>
              <th scope="col" className="py-1 pr-2">Source</th>
              <th scope="col" className="py-1">Checked</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((e) => (
              <tr key={e.id} id={`ev-${e.id}`} className="align-top target:bg-surface-2">
                <td className="py-1 pr-2 tabular">{e.id}</td>
                <td className="py-1 pr-2">{e.kind}</td>
                <td className="py-1 pr-2 font-mono break-all">{e.key}</td>
                <td className="max-w-md py-1 pr-2 font-mono break-all">{jsonPreview(e.value)}</td>
                <td className="py-1 pr-2">
                  <a href={e.sourceUrl} target="_blank" rel="noopener noreferrer nofollow">
                    {host(e.sourceUrl)}
                  </a>
                </td>
                <td className="py-1 whitespace-nowrap text-muted">{ago(e.lastCheckedAt, now)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </details>
    </Card>
  );
}

// --- page -----------------------------------------------------------------------------------

/** Copy-paste iframe for writers and launchpads; the card stays current because it loads live from us. */
function EmbedCode({ slug, name }: { slug: string; name: string }) {
  const src = `${process.env.SITE_URL || "http://localhost:3000"}/embed/p/${slug}`;
  const code = `<iframe src="${src}" title="${name.replace(/"/g, "&quot;")} evidence on UpNComing" width="440" height="360" style="border:0" loading="lazy"></iframe>`;
  return (
    <Card title="Embed" id="embed">
      <p className="text-sm text-muted">
        Put this evidence card on your site or newsletter. It updates with every check. Add <code>?theme=dark</code> to the
        link for dark backgrounds. <a href={src} target="_blank" rel="noopener">Preview</a>
      </p>
      <label htmlFor="embed-code" className="sr-only">Embed code</label>
      <textarea id="embed-code" readOnly rows={3} value={code} className="mt-3 w-full rounded border border-border bg-surface p-2 font-mono text-xs" />
    </Card>
  );
}

export default async function ProjectPage(props: PageProps<"/p/[slug]">) {
  const { slug } = await props.params;
  const [p, people, depths] = await Promise.all([getProject(slug), listPeople(), listDepths()]);
  if (!p) notFound();
  const at = depths.findIndex((d) => d.slug === slug);
  const depth = at < 0 ? null : { at: at + 1, of: depths.length, when: monthYear(depths[at]!.raiseDate) };
  const now = new Date();
  const others = otherProjectsOf(people, p.slug);
  const red = p.flags.filter((f) => f.color === "red" && f.triggered === true).length;
  const green = p.flags.filter((f) => f.color === "green" && f.triggered === true).length;
  const unknown = p.flags.filter((f) => f.color !== "info" && f.triggered === null).length;

  return (
    <article>
      <Header
        p={p}
        now={now}
        depth={depth}
        share={shareOnXUrl(p, red, green, unknown, process.env.SITE_URL || "http://localhost:3000")}
        shot={
          HAS_SHOT.has(p.slug) || HI_RES.has(p.slug) ? (
            <a href={p.websiteUrl ?? `/p/${p.slug}`} target="_blank" rel="noopener noreferrer nofollow" className="wall-screen project-shot no-underline" aria-label={`${p.name} website`}>
              <ViewTransition name={`shot-${p.slug}`} share="morph" default="none">
              {HI_RES.has(p.slug) ? (
                // In a <picture> so React doesn't preload the JPEG, which also fired whenever another page prefetched this one.
                <picture>
                  <source type="image/webp" srcSet={`/shots/${p.slug}-960.webp 960w, /shots/${p.slug}.webp 1440w, /shots/${p.slug}@2x.webp 2880w`} sizes="(max-width: 1023px) 100vw, 50vw" />
                  <img src={`/shots/${p.slug}.jpg`} srcSet={`/shots/${p.slug}.jpg 1440w, /shots/${p.slug}@2x.jpg 2880w`} sizes="(max-width: 1023px) 100vw, 50vw" alt="" width={1440} height={900} fetchPriority="high" />
                </picture>
              ) : (
                <picture>
                  <source type="image/webp" srcSet={`/tiles/${p.slug}.webp`} />
                  <img src={`/tiles/${p.slug}.jpg`} alt="" width={960} height={600} fetchPriority="high" />
                </picture>
              )}
              </ViewTransition>
            </a>
          ) : (
            <p className="project-noshot">No screenshot of this site yet.</p>
          )
        }
      />
      <section className="project-band" aria-label="At a glance">
        <div className="project-band-inner">
          <Glance p={p} red={red} green={green} unknown={unknown} />
        </div>
      </section>
      <nav aria-label="Sections" className="project-tabs">
        <div className="project-tabs-scroll">
          {SECTIONS.map(([id, label]) => (
            <a key={id} href={`#${id}`} className="nav-link">
              {label}
            </a>
          ))}
        </div>
      </nav>
      <ResearchBrief p={p} />
      <Card title="Ask about this project" id="ask">
        <AskProject slug={p.slug} name={p.name} />
      </Card>
      <Card title="Coverage" id="coverage" aside={<Link href="/methodology" className="go"><span>How scoring works</span></Link>}>
        <CoverageBars coverage={p.coverage} showReasons />
        <p className="mt-4 text-xs text-muted">Bars measure how much evidence exists, not quality. Dashed means not checked yet, never 0.</p>
      </Card>
      <Card title="Flags" id="flags" aside={<FlagCounts red={red} green={green} unknown={unknown} />}>
        <FlagList flags={p.flags} />
      </Card>
      <Team p={p} now={now} others={others} />
      <Build p={p} now={now} />
      <Product p={p} now={now} />
      <Social p={p} now={now} />
      <Token p={p} now={now} />
      <Treasury p={p} now={now} />
      <RawEvidence p={p} now={now} />
      <Card title="Your notes and export" id="notes">
        <ResearchNotes slug={p.slug} name={p.name} />
      </Card>
      <EmbedCode slug={p.slug} name={p.name} />
      <OpenEvidence />
    </article>
  );
}
