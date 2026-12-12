"use client";

import Link from "next/link";
import { useState } from "react";

type Sentence = { text: string; evidence_ids: number[]; kind: "check" | "claim" };
type Result = { answer: Sentence[]; not_in_evidence: string[]; evidence: Record<string, { key: string; kind: string; source: string }> };

const EXAMPLES = ["What did the founders build before this?", "When was the code last pushed?", "Who controls the mint?"];

/** Ask one question; the answer comes only from this page's evidence, each sentence citing it. */
export function AskProject({ slug, name }: { slug: string; name: string }) {
  const [question, setQuestion] = useState("");
  const [asked, setAsked] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [subscribe, setSubscribe] = useState(false);
  const [left, setLeft] = useState<number | null>(null);

  async function ask(q: string) {
    const text = q.trim();
    if (text.length < 3 || busy) return;
    setBusy(true);
    setError(null);
    setSubscribe(false);
    setResult(null);
    setAsked(text);
    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slug, question: text }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<Result> & { error?: string; subscribe?: boolean; left?: number | null };
      if (!res.ok) {
        setError(data.error ?? "Something went wrong answering that.");
        setSubscribe(Boolean(data.subscribe));
      } else {
        setLeft(data.left ?? null);
        setResult({ answer: data.answer ?? [], not_in_evidence: data.not_in_evidence ?? [], evidence: data.evidence ?? {} });
      }
    } catch {
      setError("Couldn't reach the site. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <form
        className="ask-form"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(question);
        }}
      >
        <label htmlFor="ask-q" className="sr-only">
          Ask about {name}
        </label>
        <input
          id="ask-q"
          className="field ask-input"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={`Ask about ${name}`}
          maxLength={300}
          autoComplete="off"
        />
        <button type="submit" className="btn" disabled={busy || question.trim().length < 3}>
          {busy ? "Checking the evidence…" : "Ask"}
        </button>
      </form>
      <div className="flex flex-wrap gap-2" aria-label="Example questions">
        {EXAMPLES.map((q) => (
          <button
            key={q}
            type="button"
            className="btn-ghost ask-example"
            disabled={busy}
            onClick={() => {
              setQuestion(q);
              void ask(q);
            }}
          >
            {q}
          </button>
        ))}
      </div>
      <div aria-live="polite">
        {error && (
          <p className="text-sm text-red">
            ✕ {error}
            {subscribe && (
              <>
                {" "}
                <Link href="/subscribe">Subscribe for unlimited questions</Link>, or come back tomorrow.
              </>
            )}
          </p>
        )}
        {result && (
          <div className="ask-answer">
            <p className="text-sm text-muted">&ldquo;{asked}&rdquo;</p>
            {result.answer.length > 0 && (
              <ul className="brief-lines">
                {result.answer.map((s, i) => (
                  <li key={i}>
                    {s.kind === "claim" && <span className="tag-claim">claim</span>}
                    {s.text}
                    <span className="cites">
                      {s.evidence_ids.map((id) => {
                        const ev = result.evidence[String(id)];
                        return (
                          <a key={id} href={`#ev-${id}`} className="cite no-underline" title={ev ? `${ev.key} · ${ev.kind}` : `Evidence ${id}`} aria-label={`Evidence ${id}`}>
                            {id}
                          </a>
                        );
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {result.not_in_evidence.length > 0 && (
              <ul className="brief-gaps">
                {result.not_in_evidence.map((g) => (
                  <li key={g}>
                    <span aria-hidden="true">?</span> <span className="sr-only">Not in the evidence: </span>
                    {g}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
      <p className="text-xs text-muted">
        Answered by AI from this page&apos;s evidence only, checked in code before it&apos;s shown, and never advice. If the evidence
        doesn&apos;t cover a question, the answer says so. Questions aren&apos;t stored.{" "}
        {left !== null && `${left} free question${left === 1 ? "" : "s"} left today. `}
        <Link href="/subscribe">Unlimited questions</Link>
      </p>
    </div>
  );
}
