import type { Metadata } from "next";
import Link from "next/link";
import { BoreHead } from "@/components/BoreHead";
import { BoreTunnel } from "@/components/BoreTunnel";
import { LayerEnd } from "@/components/LayerEnd";
import { NameStatus } from "@/components/NameStatus";
import { ProjectThumb } from "@/components/ProjectThumb";
import { TrackRecord } from "@/components/TrackRecord";
import { listPeople } from "@/lib/people";

export const metadata: Metadata = {
  title: "People",
  description: "Every founder and team member named on a tracked raise, with every raise they appear on.",
  alternates: { canonical: "/people" },
};
export const revalidate = 2700; // 45 min: data jobs run hourly, and faster refresh drained Neon network transfer

export default async function PeoplePage() {
  const people = (await listPeople()).sort((a, b) => b.projects.length - a.projects.length || a.name.localeCompare(b.name));
  const repeat = people.filter((p) => p.projects.length > 1).length;
  const withGithub = people.filter((p) => p.github).length;
  const anonymous = people.filter((p) => p.anonymous).length;
  return (
    <div>
      <BoreHead
        title="People"
        figure={
          <BoreTunnel
            tiles={[...people]
              .sort((a, b) => b.projects.length - a.projects.length)
              .flatMap((p) => p.projects.map((x) => ({ slug: x.slug, lit: p.projects.length > 1 })))}
            caption={
              <>
                <b>Lit</b> a founder on 2+ raises · {repeat} of {people.length} people
              </>
            }
          />
        }
        lede={
          <>
            Everyone a project or launchpad named as team, joined across raises only when they share a published GitHub, X or
            LinkedIn link. People on more than one raise come first. We never try to identify pseudonymous founders.
          </>
        }
        readings={[
          ["People", String(people.length)],
          ["On 2+ raises", `${repeat} of ${people.length}`],
          ["With GitHub", `${withGithub} of ${people.length}`],
          ["Pseudonymous", `${anonymous} of ${people.length}`],
        ]}
      />
      <section className="stratum" aria-labelledby="people">
        <div className="stratum-head">
          <h2 id="people" className="section-title">
            Team members
          </h2>
          <p className="stratum-reading">Repeat founders first</p>
          <p className="stratum-note">then A to Z</p>
        </div>
        <ul className="stratum-body divide-y divide-border">
          {people.map((p) => (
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
              <NameStatus name={p.name} anonymous={p.anonymous} />
              <span className="text-muted text-sm"> · {p.projects.length === 1 ? "1 raise" : `${p.projects.length} raises`}</span>
              <TrackRecord projects={p.projects} />
              </div>
            </li>
          ))}
        </ul>
      </section>
      <LayerEnd>That&apos;s all {people.length} people.</LayerEnd>
    </div>
  );
}
