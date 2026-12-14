"use client";

import Link from "next/link";
import { useMemo, useState, ViewTransition } from "react";
import type { ProjectSummaryRow } from "@/lib/types";
import { raised as raisedText, date, host, isFresh, monthYear, usd } from "@/lib/format";
import { BoreHead } from "./BoreHead";
import { DepthRail } from "./DepthRail";
import { ProjectsTable } from "./ProjectsTable";
import { SuggestProject } from "./SuggestProject";

/** Name or ticker contains the search ("$sol" finds ticker SOL). */
function matches(name: string, ticker: string | null, q: string) {
  const t = q.replace(/^\$/, "");
  return name.toLowerCase().includes(q) || (ticker ?? "").toLowerCase().includes(t);
}

export type WallProject = {
  slug: string;
  name: string;
  ticker: string | null;
  launchpad: string;
  category: string;
  raiseDate: string | null;
  raisedUsd: number | null;
  liquidity: number | null | "none";
  red: number;
  green: number;
  unknown: number;
  shot: { src: string; src2x: string | null; width: number; height: number } | null;
  /** What the project says about itself, read from its own site's description tag. A claim, not a check. */
  claim: { text: string | null; url: string; capturedAt: string } | null;
};


function month(iso: string | null, style: "short" | "long" = "short") {
  return iso ? new Date(iso).toLocaleDateString("en-GB", { month: style, year: "numeric", timeZone: "UTC" }) : null;
}

const pad2 = (n: number) => String(n).padStart(2, "0");
const webp = (jpg: string, suffix = "") => jpg.replace(/\.jpg$/, `${suffix}.webp`);

/** The frame: a quiet browser bar, then the project's site. As you scroll past, the site scrolls inside it. */
function Frame({ p, first }: { p: WallProject; first: boolean }) {
  const shot = p.shot;
  // How far the captured page can move up inside the 16:10 window, as a share of its own height.
  return (
    <Link href={`/p/${p.slug}`} className="show-frame no-underline" aria-hidden tabIndex={-1}>
      <span className="show-bar" aria-hidden>
        <span className="show-dots">
          <i />
          <i />
          <i />
        </span>
        <span className="show-url">{p.claim ? host(p.claim.url) : p.name}</span>
      </span>
      <span className="show-window">
        {/* Sits behind the screenshot, so a frame whose image hasn't loaded yet still names the project. */}
        {shot && <span className="show-empty show-under">{p.ticker ? `$${p.ticker}` : p.name}</span>}
        {shot ? (
          <ViewTransition name={`shot-${p.slug}`} share="morph" default="none">
          {/* WebP only (made by scripts/shot-webp.mjs): every browser we support reads it, and a JPEG fallback doubled the page's image weight. */}
          {/* eslint-disable-next-line @next/next/no-img-element -- static captures with their own sizes; next/image needs a loader on Workers */}
          <img
            className="show-img"
            // Full captures have 960/1440/2880 WebPs; an older tunnel tile only has its own 960px WebP.
            src={shot.src2x ? webp(shot.src, "-960") : webp(shot.src)}
            srcSet={shot.src2x ? `${webp(shot.src, "-960")} 960w, ${webp(shot.src)} 1440w, ${webp(shot.src2x)} 2880w` : undefined}
            sizes="(max-width: 900px) 100vw, 40rem" // the frame column is about 650px wide at most
            width={shot.width}
            height={shot.height}
            alt=""
            loading={first ? "eager" : "lazy"}
            fetchPriority={first ? "high" : "auto"}
            decoding="async"
            style={{ "--ratio": (shot.height / shot.width).toFixed(4) } as React.CSSProperties}
          />
          </ViewTransition>
        ) : (
          <span className="show-empty show-unknown">
            <span className="show-sticker">{p.ticker ? `$${p.ticker}` : p.name}</span>
            <span className="show-unknown-note">? No capture of this site yet</span>
          </span>
        )}
      </span>
    </Link>
  );
}

// A raise from the last 30 days gets Dig's "Found one" pose (brand guide: new projects on Discover).
const FRESH_DAYS = 30;

function Showcase({ p, i, total, fresh }: { p: WallProject; i: number; total: number; fresh: boolean }) {
  return (
    <li className="show" id={`raise-${p.slug}`}>
      <article className="show-card" aria-labelledby={`show-${p.slug}`}>
        <div className="show-text">
          <p className="show-count">
            {pad2(i + 1)} of {total} · {month(p.raiseDate, "long") ?? "date not recorded"}
          </p>
          {fresh && (
            <p className="found-tag">
              {/* eslint-disable-next-line @next/next/no-img-element -- static brand SVG */}
              <img src="/brand/dig-found.svg" alt="" aria-hidden width={40} height={40} />
              New raise, last {FRESH_DAYS} days
            </p>
          )}
          <h2 id={`show-${p.slug}`} className="show-name">
            <Link href={`/p/${p.slug}`} className="no-underline">
              {p.name}
            </Link>
          </h2>
          <p className="show-meta">
            {p.ticker ? `$${p.ticker} · ` : ""}
            {p.launchpad} · {p.category}
          </p>

          {p.claim?.text ? (
            <figure className="show-claim">
              <blockquote>“{p.claim.text}”</blockquote>
              <figcaption>
                <span className="claim-tag">Claim</span> from{" "}
                <a href={p.claim.url} target="_blank" rel="noopener noreferrer nofollow">
                  {host(p.claim.url)}
                </a>
                , read {date(p.claim.capturedAt)}
              </figcaption>
            </figure>
          ) : (
            // Not read yet says nothing a reader can use, so only a read-but-empty site gets a line.
            p.claim && <p className="show-claim-none">Their site gives no one-line description.</p>
          )}

          <dl className="show-facts">
            <div>
              <dt>Raised</dt>
              <dd>{p.raisedUsd !== null ? raisedText(p.raisedUsd) : <span className="text-grey">? Unknown</span>}</dd>
            </div>
            <div>
              <dt>Market</dt>
              <dd>
                {p.liquidity === "none" ? "No pool yet" : p.liquidity === null ? <span className="text-grey">? Unknown</span> : `${usd(p.liquidity, { compact: true })} liquidity`}
              </dd>
            </div>
            <div>
              <dt>Flags</dt>
              <dd className="tabular">
                <span className="text-red">✕ {p.red}</span> <span className="text-green">✓ {p.green}</span> <span className="text-grey">? {p.unknown}</span>
                <span className="sr-only">
                  {p.red} red, {p.green} green, {p.unknown} unknown
                </span>
              </dd>
            </div>
          </dl>

          <Link href={`/p/${p.slug}`} className="btn no-underline">
            See the evidence <span aria-hidden>→</span>
          </Link>
        </div>
        <Frame p={p} first={i < 2} />
      </article>
    </li>
  );
}

/** Discover: one pinned section per raise, newest first. While a section is pinned, the project's own site scrolls inside its frame. */
type Scope = "all" | "utility" | "trading";
type Counts = { total: number; utility: number; trading: number };
const LEDE: Record<Scope, (c: Counts) => string> = {
  all: (c) => `All ${c.total} Solana startup raises. Utility shows the ${c.utility} where we checked both something people can use and something built. Trading shows the ${c.trading} whose token has a DEX pool. `,
  utility: (c) => `${c.utility} of ${c.total} Solana startup raises are utility projects: something people can use and something built, both checked. `,
  trading: (c) => `${c.trading} of ${c.total} Solana startup raises trade on a DEX: a pool was found for their token. `,
};

export function DiscoverWall({ projects, rows, nowIso }: { projects: WallProject[]; rows: ProjectSummaryRow[]; nowIso: string }) {
  const [view, setView] = useState<"showcase" | "table">("showcase");
  const [search, setSearch] = useState("");
  const utilityCount = projects.filter((p) => p.category === "utility").length;
  // Trading: a DEX pool was found (the same test as Overview's "Trading on a DEX"); unknown or no pool is left out.
  const tradingCount = projects.filter((p) => typeof p.liquidity === "number").length;
  // Every raise shows by default; Utility and Trading narrow it.
  const [scope, setScope] = useState<Scope>("all");
  const inScope = (category: string, trading: boolean) =>
    scope === "all" || (scope === "utility" ? category === "utility" : trading);
  const q = search.trim().toLowerCase();
  const scoped = projects.filter((p) => inScope(p.category, typeof p.liquidity === "number"));
  const shown = q ? scoped.filter((p) => matches(p.name, p.ticker, q)) : scoped;
  const scopedRows = rows.filter((r) => inScope(r.category, !r.noPool && r.liquidity.value !== null));
  const shownRows = q ? scopedRows.filter((r) => matches(r.name, r.ticker, q)) : scopedRows;
  const dated = projects.map((p) => p.raiseDate).filter((d): d is string => Boolean(d)).sort();
  const layers = useMemo(
    () =>
      shown.map((p) => {
        const when = monthYear(p.raiseDate) ?? "No date";
        return { id: `raise-${p.slug}`, chip: when, label: `${p.name}, ${when}` };
      }),
    [shown],
  );

  return (
    <div>
      <BoreHead
        title="Discover"
        lede={`${LEDE[scope]({ total: projects.length, utility: utilityCount, trading: tradingCount })}Newest first, each beside its own website. A Claim tag marks the team's own words; the facts next to it are what we checked.`}
        readings={[
          ["Showing", `${scoped.length} of ${projects.length}`],
          ["Newest", month(dated.at(-1) ?? null, "long") ?? "not recorded"],
          ["Oldest", month(dated[0] ?? null, "long") ?? "not recorded"],
          ["Order", "raise date"],
        ]}
      >
        <div role="search" className="wall-search">
          <label htmlFor="wall-q" className="sr-only">
            Search raises by name or ticker
          </label>
          <input
            id="wall-q"
            aria-label="Search raises by name or ticker"
            type="search"
            className="wall-search-input"
            placeholder="Name or $ticker"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          <p className="wall-search-count" aria-live="polite">
            {q ? `${shown.length} of ${scoped.length}` : ""}
          </p>
        </div>
        <div className="wall-toggle" role="group" aria-label="Which projects">
          <button type="button" aria-pressed={scope === "all"} onClick={() => setScope("all")}>
            All <span className="tabular">{projects.length}</span>
          </button>
          {utilityCount > 0 && (
            <button type="button" aria-pressed={scope === "utility"} onClick={() => setScope("utility")}>
              Utility <span className="tabular">{utilityCount}</span>
            </button>
          )}
          {tradingCount > 0 && (
            <button type="button" aria-pressed={scope === "trading"} onClick={() => setScope("trading")}>
              Trading <span className="tabular">{tradingCount}</span>
            </button>
          )}
        </div>
        <div className="wall-toggle" role="group" aria-label="View">
          <button type="button" aria-pressed={view === "showcase"} onClick={() => setView("showcase")}>
            Showcase
          </button>
          <button type="button" aria-pressed={view === "table"} onClick={() => setView("table")}>
            Table
          </button>
        </div>
      </BoreHead>

      {q && shown.length === 0 ? (
        <p className="wall-empty">
          No {scope === "utility" ? "utility project" : scope === "trading" ? "trading project" : "raise"} we track matches &ldquo;{search.trim()}&rdquo;.{" "}
          {scope !== "all" && (
            <button type="button" className="link-button" onClick={() => setScope("all")}>
              Search all {projects.length}
            </button>
          )}{" "}
          <a href="#suggest">Suggest it below</a> and we&apos;ll look into it.
        </p>
      ) : view === "table" ? (
        <div className="page-enter">
          <ProjectsTable rows={shownRows} nowIso={nowIso} />
        </div>
      ) : (
        <>
          <ol className="show-list">
            {shown.map((p) => (
              <Showcase key={p.slug} p={p} i={scoped.indexOf(p)} total={scoped.length} fresh={isFresh(p.raiseDate, nowIso, FRESH_DAYS)} />
            ))}
          </ol>
          <DepthRail layers={layers} label="Jump to a raise" />
          {/* Dig's sign-off, as on the other lists; here the way on is Compare, not back to this page. */}
          <div className="layer-end">
            {/* eslint-disable-next-line @next/next/no-img-element -- static brand SVG */}
            <img src="/brand/dig-peek.svg" alt="" aria-hidden width={80} height={80} />
            <p>
              That&apos;s all {scoped.length}, back to {month(dated[0] ?? null, "long") ?? "the first raise"}.{" "}
              <Link href="/compare">Compare any three side by side</Link>
            </p>
          </div>
        </>
      )}
      <SuggestProject />
    </div>
  );
}
