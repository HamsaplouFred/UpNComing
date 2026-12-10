"use client";

import Link from "next/link";
import { useState } from "react";
import type { PersonGroup } from "@/lib/people";
import { NameStatus } from "./NameStatus";
import { ProjectThumb } from "./ProjectThumb";
import { TrackRecord } from "./TrackRecord";

type Only = "all" | "founders" | "repeat" | "pseudonymous";
const ONLY: [Only, string][] = [
  ["all", "Everyone"],
  ["founders", "Founders"],
  ["repeat", "On 2+ raises"],
  ["pseudonymous", "Pseudonymous"],
];

const isFounder = (p: PersonGroup) => p.projects.some((x) => /founder/i.test(x.role));
const keep: Record<Only, (p: PersonGroup) => boolean> = {
  all: () => true,
  founders: isFounder,
  repeat: (p) => p.projects.length > 1,
  pseudonymous: (p) => p.anonymous === true,
};

/** Team members with a search (name or project) and one filter at a time. */
export function PeopleList({ people }: { people: PersonGroup[] }) {
  const [q, setQ] = useState("");
  const [only, setOnly] = useState<Only>("all");
  const needle = q.trim().toLowerCase();
  const shown = people.filter(
    (p) => keep[only](p) && (!needle || p.name.toLowerCase().includes(needle) || p.projects.some((x) => x.name.toLowerCase().includes(needle))),
  );
  return (
    <>
      <div className="people-tools">
        <label htmlFor="people-q" className="sr-only">
          Search people by name or project
        </label>
        <input
          id="people-q"
          type="search"
          aria-label="Search people by name or project"
          className="wall-search-input"
          placeholder="Search a name or project"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <div className="wall-toggle" role="group" aria-label="Show only">
          {ONLY.map(([k, label]) => (
            <button key={k} type="button" aria-pressed={only === k} onClick={() => setOnly(k)}>
              {label} <span className="people-count">{people.filter(keep[k]).length}</span>
            </button>
          ))}
        </div>
        <p className="wall-search-count" aria-live="polite">
          {shown.length} of {people.length}
        </p>
      </div>
      {shown.length === 0 ? (
        <p className="wall-empty">Nobody matches that. Try another name, or clear the search.</p>
      ) : (
        <ul className="divide-y divide-border">
          {shown.map((p) => (
            <li key={p.key} className="log-row thumb-row py-3">
              <span className="thumb-stack">
                {p.projects.slice(0, 3).map((x) => (
                  <ProjectThumb key={x.slug} slug={x.slug} name={x.name} />
                ))}
              </span>
              <div>
                <Link href={`/people/${p.key}`} className="font-semibold">
                  {p.name}
                </Link>
                {/* The count stays with the name; the chip comes after, so on a phone it wraps whole instead of stranding "· 1 raise". */}
                <span className="whitespace-nowrap text-muted text-sm">{"\u00a0· "}{p.projects.length === 1 ? "1 raise" : `${p.projects.length} raises`}</span>
                <NameStatus name={p.name} anonymous={p.anonymous} />
                <TrackRecord projects={p.projects} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
