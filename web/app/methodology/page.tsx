import type { Metadata } from "next";
import Link from "next/link";
import { QUESTIONS } from "@/lib/aiRules";
import { FREE_PER_DAY } from "@/lib/askLimit";
import { QUIET_DAYS } from "@/lib/earlierWork";
import { RULES, RULE_ORDER, METHODOLOGY_VERSION, METHODOLOGY_DATE } from "@/lib/rules";

export const metadata: Metadata = {
  alternates: { canonical: "/methodology" },
  title: "Methodology",
  description: "How UpNComing collects evidence, separates claims from checks, scores evidence coverage and raises flags.",
};

const BARS = [
  ["Traction", "An independent source reports usage or revenue (DefiLlama TVL or revenue, a credible third-party report)", "Company-reported usage only, or weak signals", "Checked and nothing found (? when not checked)"],
  ["Build", "3+ public non-fork repos pushed in the last 30 days, or verified shipping (an App Store listing, a GitHub release in the last 180 days)", "Some public code or shipping evidence, older or thin", "None found"],
  ["Runway", "18 months or more (labelled company-reported where it is)", "9 to 18 months", "Under 9 months (unknown shows as ?, not 0)"],
  ["Market", "Liquidity of $250K or more and 1,000+ holders", "One of the two", "Neither (? when neither was checked)"],
  ["Safety", "Freeze authority off; mint authority off or held by a labelled treasury or multisig; no incident", "Unlabelled mint authority, or an incident resolved with reimbursement", "Active freeze authority or an unresolved incident (? when not checked)"],
] as const;

export default function MethodologyPage() {
  return (
    <div className="read-page">
      <h1 className="page-title">Methodology</h1>
      <p className="text-sm text-muted">
        Version {METHODOLOGY_VERSION}, {METHODOLOGY_DATE}. Changes in this version: notes (grey) separated from flags;
        &quot;No market yet&quot; is now a note; &quot;Trades below raise&quot; now compares against the raise price per token;
        new note &quot;Valued below its treasury&quot;; unknown bars show as ?, not 0; the list is sorted by raise date.
      </p>

      <section className="space-y-2">
        <h2 className="section-title">Evidence, not advice</h2>
        <p>
          UpNComing collects public evidence about each project and shows it with its source and the time it was checked. We
          never say whether to buy or sell, and we never estimate a number we couldn&apos;t source: it shows as{" "}
          <em>Unknown</em>.
        </p>
        <p>
          Every item is either a <strong>check</strong> (something we verified from a source, such as onchain data, GitHub or
          DexScreener) or a <strong>claim</strong> (something the team or launchpad says, such as a company-reported runway).
          Claims are always labelled.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="section-title">Where the evidence comes from</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>Code: GitHub&apos;s public API for repos the project or its website links to.</li>
          <li>Token: Solana mint accounts and top holders (labelled pools, treasuries and program accounts are separated from wallets).</li>
          <li>Market: DexScreener. &quot;No pool found&quot; is recorded too.</li>
          <li>Usage: DefiLlama TVL and revenue, and Apple App Store listings.</li>
          <li>Treasury and governance: onchain balances of labelled treasury accounts, and editor-entered decisions with a source link.</li>
          <li>The project&apos;s own website: whether it&apos;s up, the pages and links it publishes, and how old its domain is.</li>
          <li>Social: public posts on X about the project, news coverage and Hacker News. Posts are what other people say, never checked facts.</li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="section-title">Evidence coverage bars</h2>
        <p>
          Each project gets five bars from 0 to 2. They measure <strong>how much verifiable evidence exists</strong>, not
          whether the project is good. A bar we haven&apos;t checked shows as <strong>?</strong> with a dashed outline, never
          as 0. The list is sorted by raise date, not by these bars.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-muted">
              <tr>
                <th scope="col" className="py-1 pr-3">Bar</th>
                <th scope="col" className="py-1 pr-3">2</th>
                <th scope="col" className="py-1 pr-3">1</th>
                <th scope="col" className="py-1">0</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border align-top">
              {BARS.map(([name, two, one, zero]) => (
                <tr key={name}>
                  <th scope="row" className="py-2 pr-3 font-medium">{name}</th>
                  <td className="py-2 pr-3">{two}</td>
                  <td className="py-2 pr-3">{one}</td>
                  <td className="py-2">{zero}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-sm text-muted">
          A project is never marked down because its business doesn&apos;t publish code: verified shipping counts for Build.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="section-title">Flags</h2>
        <p>
          Each flag is <strong>triggered</strong>, <strong>checked and not found</strong>, or <strong>Unknown</strong> (not
          enough evidence to decide). Unknown is never shown as passing.
        </p>
        <div className="grid gap-4 sm:grid-cols-3">
          {(["red", "green", "info"] as const).map((color) => (
            <div key={color}>
              <h3 className={`mb-1 text-sm font-semibold ${color === "red" ? "text-red" : color === "green" ? "text-green" : "text-muted"}`}>
                {color === "red" ? "Red flags" : color === "green" ? "Green flags" : "Notes (never counted as flags)"}
              </h3>
              <ul className="list-disc pl-5 text-sm">
                {RULE_ORDER.filter((id) => RULES[id]?.color === color).map((id) => (
                  <li key={id}>{RULES[id]?.title}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="section-title">The research brief and Ask</h2>
        <p>
          The research brief on a project page is written by AI from that project&apos;s evidence only. It answers the same six
          questions for every project: {Object.values(QUESTIONS).join(" ")} For each one it also names what it couldn&apos;t
          verify, instead of guessing.
        </p>
        <p>
          Before a brief is shown it is checked in code: every sentence must cite real evidence from the project&apos;s page, a
          sentence marked as a check cites only things we verified and a claim cites only what the team or launchpad says, and
          advice, price talk and speculation are refused. It&apos;s rewritten only when the evidence changes.
        </p>
        <p>
          Ask about this project works the same way for one question at a time: the answer comes from the page&apos;s evidence
          only, passes the same checks, and says so when the evidence doesn&apos;t cover the question. We don&apos;t store
          questions. Each answer is a paid call to an AI model, so visitors get {FREE_PER_DAY} free questions a day (reset at midnight UTC), counted with a one-way
          hash of the IP address; <Link href="/subscribe">subscribers</Link> ask as many as they like.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="section-title">What the token is for</h2>
        <p>
          Many startups launch a token to fund the team from trading fees, and the token itself has no use. So for every project
          we read up to 8 pages of its own website, and an AI model picks out the sentences that say what the project&apos;s
          own token does: governance, staking, revenue to holders, paying in the product, or access and discounts. Each use is
          shown with the site&apos;s sentence, quoted word for word, and labelled a claim: we record what the site says, not
          whether the token really works that way. Holders deciding treasury proposals through futarchy also counts, and that
          one we check onchain. Trading fees that fund the team don&apos;t count as a use. When the site states no use and there
          is no futarchy treasury, the project gets the red flag &ldquo;No stated use for the token&rdquo;. When we couldn&apos;t
          read the site, it stays Unknown.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="section-title">Utility projects</h2>
        <p>
          Discover starts with utility projects. A project counts as one when we checked both something people can use (an app
          that answers, an App Store or Google Play listing linked from its site, or a protocol DefiLlama tracks) and something
          built (a public repository that isn&apos;t a fork, or a protocol DefiLlama tracks). &ldquo;Other&rdquo; means not shown
          to be a utility project yet, not a judgement. An editor&apos;s label wins over the rule; where the rule decided, the
          project page links to the evidence it used.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="section-title">Founders&apos; earlier work</h2>
        <p>
          For founders with a published GitHub account we read their own repositories and the organisations they publicly belong
          to. Work with a public push in the last {QUIET_DAYS} days shows as active; older work shows as quiet, which says
          nothing about whether it stopped. Work on the project itself is left out. Earlier tokens come from the project&apos;s
          deployer wallet, read onchain, with whether each still has a trading pool.
        </p>
      </section>

      <p>
        Found a mistake? <Link href="/corrections">Request a correction</Link>.
      </p>
    </div>
  );
}
