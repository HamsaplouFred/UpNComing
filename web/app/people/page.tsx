import type { Metadata } from "next";
import { BoreHead } from "@/components/BoreHead";
import { BoreRoster } from "@/components/BoreRoster";
import { LayerEnd } from "@/components/LayerEnd";
import { PeopleList } from "@/components/PeopleList";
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
          <BoreRoster
            names={people.map((p) => ({ key: p.key, name: p.name, raises: p.projects.length, pseudonym: p.anonymous === true }))}
            caption={
              <>
                <b>Lit</b> on 2+ raises · {repeat} of {people.length} · <span className="bore-roster-key">mono</span> a pseudonym · {anonymous} of {people.length}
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
        wide
        headline={{ value: String(people.length), label: `people named behind these raises. ${repeat} of them ${repeat === 1 ? "has" : "have"} been on more than one raise.` }}
        readings={[
          ["With GitHub", `${withGithub} of ${people.length}`],
          ["Pseudonymous", `${anonymous} of ${people.length}`],
        ]}
      />
      <section className="stratum stratum-wide" aria-labelledby="people">
        <div className="stratum-head">
          <h2 id="people" className="section-title">
            Team members
          </h2>
          <p className="stratum-reading">Repeat founders first</p>
          <p className="stratum-note">then A to Z</p>
        </div>
        <div className="stratum-body">
          <PeopleList people={people} />
        </div>
      </section>
      <LayerEnd>That&apos;s all {people.length} people.</LayerEnd>
    </div>
  );
}
