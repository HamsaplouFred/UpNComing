import { Card } from "@/components/ui";
import { type Cited, isBrief, QUESTION_KEYS, QUESTIONS } from "@/lib/brief";
import type { ProjectDetail } from "@/lib/data";
import { date, host } from "@/lib/format";
import type { EvidenceItem } from "@/lib/types";

/** Citation numbers are evidence ids: the same number as the # column of the Evidence table. */
export function Cites({ ids, byId }: { ids: number[]; byId: Map<number, EvidenceItem> }) {
  return (
    <span className="cites">
      {ids.map((id) => {
        const item = byId.get(id);
        return (
          <a
            key={id}
            href={`#ev-${id}`}
            className="cite no-underline"
            title={item ? `${item.key} · ${item.kind} · ${host(item.sourceUrl)}` : `Evidence ${id}`}
            aria-label={`Evidence ${id}${item ? `: ${item.key}` : ""}`}
          >
            {id}
          </a>
        );
      })}
    </span>
  );
}

function Lines({ items, byId }: { items: (Cited & { kind?: "check" | "claim" })[]; byId: Map<number, EvidenceItem> }) {
  return (
    <ul className="brief-lines">
      {items.map((s, i) => (
        <li key={i}>
          {s.kind === "claim" && <span className="tag-claim">claim</span>}
          {s.text}
          <Cites ids={s.evidence_ids} byId={byId} />
        </li>
      ))}
    </ul>
  );
}

function Gaps({ items }: { items: string[] }) {
  if (!items.length) return null;
  return (
    <ul className="brief-gaps">
      {items.map((g) => (
        <li key={g}>
          <span aria-hidden="true">?</span> <span className="sr-only">Not verified: </span>
          {g}
        </li>
      ))}
    </ul>
  );
}

/** The AI research brief: five fixed questions, each answered only from cited evidence, with what
 * couldn't be verified named instead of guessed. */
export function ResearchBrief({ p }: { p: ProjectDetail }) {
  if (!p.summary) {
    return (
      <Card title="Research brief" id="brief">
        <p className="text-sm text-muted">
          No brief yet. It&apos;s written after the daily checks, once there is evidence to cite. The facts below are already here.
        </p>
      </Card>
    );
  }
  const b = p.summary.body;
  const byId = new Map(p.evidence.map((e) => [e.id, e]));
  return (
    <Card title="Research brief" id="brief" aside={<span className="text-xs text-muted">{date(p.summary.createdAt)}</span>}>
      <div className="space-y-5">
        {b.overview.length > 0 && <Lines items={b.overview} byId={byId} />}
        {isBrief(b) ? (
          <dl className="brief-questions">
            {QUESTION_KEYS.map((k) => {
              const a = b.brief[k];
              return (
                <div key={k} className="brief-question">
                  <dt>{QUESTIONS[k]}</dt>
                  <dd>
                    {a.sentences.length > 0 ? <Lines items={a.sentences} byId={byId} /> : null}
                    <Gaps items={a.not_verified} />
                  </dd>
                </div>
              );
            })}
          </dl>
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 [overflow-wrap:anywhere] md:grid-cols-2">
            <div>
              <h3 className="mb-1 text-sm font-semibold">What we checked</h3>
              {b.checks.length ? <Lines items={b.checks} byId={byId} /> : <p className="text-sm text-muted">None.</p>}
            </div>
            <div>
              <h3 className="mb-1 text-sm font-semibold">What the team or launchpad says</h3>
              {b.claims.length ? <Lines items={b.claims.map((c) => ({ ...c, kind: "claim" as const }))} byId={byId} /> : <p className="text-sm text-muted">None.</p>}
            </div>
          </div>
        )}
        {b.changes_since_last_month.length > 0 && (
          <div>
            <h3 className="mb-1 text-sm font-semibold">What changed in the last 30 days</h3>
            <Lines items={b.changes_since_last_month} byId={byId} />
          </div>
        )}
        {b.unknowns.length > 0 && (
          <div>
            <h3 className="mb-1 text-sm font-semibold">Biggest gaps</h3>
            <Gaps items={b.unknowns} />
          </div>
        )}
        <p className="text-xs text-muted">
          Written by AI from this page&apos;s evidence only, and checked in code before it&apos;s shown: every sentence cites the
          evidence it rests on (the numbers link to it), claims are kept apart from checks, and advice is not allowed. Not advice.
        </p>
      </div>
    </Card>
  );
}
