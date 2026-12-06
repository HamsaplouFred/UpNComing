import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  alternates: { canonical: "/about" },
  title: "About",
  description: "UpNComing is an independent evidence layer for onchain startup raises. Projects and launchpads cannot pay for coverage or rankings.",
};

export default function AboutPage() {
  return (
    <div className="read-page">
      <div className="about-hello">
        {/* eslint-disable-next-line @next/next/no-img-element -- static brand SVG */}
        <img src="/brand/dig-wave.svg" alt="Dig, the UpNComing mole, waving hello" width={128} height={128} className="dig-wave" />
        <h1 className="page-title">About UpNComing</h1>
      </div>
      <p>
        Investors commit millions to onchain startup raises with little more than a social feed to go on. UpNComing collects the
        evidence that exists (team, code, product, token, treasury) for early Solana startup tokens, whichever launchpad they used or none, and shows it with a source
        for every fact, before you buy and after.
      </p>

      <section aria-labelledby="independence" className="space-y-2">
        <h2 id="independence" className="section-title">
          Independence
        </h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            Projects and launchpads <strong>cannot pay</strong> for coverage, rankings, badges, placement or wording.
          </li>
          <li>
            Businesses that use our data (embeds, API, screening) pay for access and integration, never for how anything is
            scored or shown.
          </li>
          <li>
            A launchpad that embeds UpNComing sees the same evidence everyone else sees, including the red flags on its own
            projects.
          </li>
          <li>Scores measure how much verifiable evidence exists, never whether to buy.</li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="section-title">Privacy</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            For founders, we record only public, professional information tied to their role in the project, and only through
            links they or the project published. We never try to identify pseudonymous founders.
          </li>
          <li>The wallet check is read-only, and we don&apos;t store the address.</li>
          <li>Your watchlist lives only in your browser. There are no tracking pixels or ad networks.</li>
        </ul>
      </section>


      <p>
        Dig, our mole, digs up the evidence. He shows what was found and never tells you what to buy.
      </p>

      <p>
        <Link href="/methodology">How we collect and score evidence</Link> · <Link href="/corrections">Request a correction</Link>
      </p>
      <p className="text-sm text-muted">Not financial advice.</p>
    </div>
  );
}
