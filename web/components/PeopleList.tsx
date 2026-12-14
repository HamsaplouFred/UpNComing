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

/** The list's order is repeat founders first, then A to Z (lib/people.ts), so consecutive runs make the index. */
function indexOf(people: PersonGroup[]): { mark: string; people: PersonGroup[] }[] {
  return people.reduce<{ mark: string; people: PersonGroup[] }[]>((groups, p) => {
    const first = p.name.trim().normalize("NFD").charAt(0).toUpperCase(); // "É" files under E
    const mark = p.projects.length > 1 ? "On 2+ raises" : /[A-Z]/.test(first) ? first : "#";
    const last = groups.at(-1);
    return last?.mark === mark
      ? [...groups.slice(0, -1), { mark, people: [...last.people, p] }]
      : [...groups, { mark, people: [p] }];
  }, []);
}

function Person({ p }: { p: PersonGroup }) {
  return (
    <li className="thumb-row name-entry">
      <span className="thumb-stack">
        {p.projects.slice(0, 3).map((x) => (
          <ProjectThumb key={x.slug} slug={x.slug} name={x.name} />
        ))}
      </span>
      <div>
        {/* No prefetch: the index puts dozens of these on screen at once. */}
        <Link href={`/people/${p.key}`} className="name-entry-name" prefetch={false}>
          {p.name}
        </Link>
        {/* The count stays with the name; the chip comes after, so on a phone it wraps whole instead of stranding "· 1 raise". */}
        <span className="whitespace-nowrap text-muted text-sm">{"\u00a0· "}{p.projects.length === 1 ? "1 raise" : `${p.projects.length} raises`}</span>
        <NameStatus name={p.name} anonymous={p.anonymous} />
        <TrackRecord projects={p.projects} />
      </div>
    </li>
  );
}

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
        <div className="name-index">
          {indexOf(shown).map((g, i) => (
            <section key={`${g.mark}-${i}`} className="name-letter" data-repeat={g.mark.length > 1 || undefined} aria-label={g.mark === "#" ? "Other names" : g.mark}>
              <p className="name-letter-mark" aria-hidden>
                {g.mark}
              </p>
              <ul>
                {g.people.map((p) => (
                  <Person key={p.key} p={p} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
