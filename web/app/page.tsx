import Link from "next/link";
import { Tunnel } from "@/components/Tunnel";
import { freshness, listProjects, rank } from "@/lib/data";
import { ago } from "@/lib/format";

export const revalidate = 2700; // 45 min: data jobs run hourly, and faster refresh drained Neon network transfer
export const metadata = { alternates: { canonical: "/" } };

const STATEMENT =
  "Every startup raise on Solana, checked the slow way. Team, code, token and treasury, each fact with its source. Unknown never means passed.";

export default async function HomePage() {
  const now = new Date();
  const [projects, fresh] = await Promise.all([listProjects(), freshness()]);

  return (
    <div>
      <Tunnel
        projects={rank(projects).map(({ slug, name, ticker, launchpad, launchpadSlug, category, raiseDate, red, green, unknown }) => ({
          slug, name, ticker, launchpad, launchpadSlug, category, raiseDate, red, green, unknown,
        }))}
      />
      <section aria-labelledby="statement-h" className="home-statement">
        <h2 id="statement-h" className="sr-only">
          What UpNComing does
        </h2>
        <p className="fill-words home-statement-text">
          {STATEMENT.split(" ").map((w, i) => (
            <span key={i}>{w} </span>
          ))}
        </p>
        <div className="home-statement-side">
          <dl className="bore-readings">
            <div>
              <dt>Raises tracked</dt>
              <dd>{projects.length}</dd>
            </div>
            <div>
              <dt>Last checked</dt>
              <dd>{ago(fresh, now)}</dd>
            </div>
          </dl>
          <div className="flex flex-wrap items-center gap-6">
            <Link href="/discover" className="btn no-underline">
              Browse all {projects.length} <span aria-hidden>→</span>
            </Link>
            <Link href="/methodology" className="go">
              <span>How we check</span>
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
