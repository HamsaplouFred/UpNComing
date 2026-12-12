import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { buildAskPack, cleanQuestion } from "@/lib/ask";
import { AskUnavailable, askClaude } from "@/lib/askClaude";
import { allowance, askerId, logAsk, subscriberId } from "@/lib/askLimit";
import { currentWallet } from "@/lib/auth";
import { getProject } from "@/lib/data";
import { sameOrigin } from "@/lib/origin";
import { validSlug } from "@/lib/research";
import { subscribedUntil } from "@/lib/subscription";

export const dynamic = "force-dynamic";

const fail = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ error, ...extra }, { status, headers: { "cache-control": "no-store" } });

/** Answer one question about one project from its evidence only. Body: { slug, question }. */
export async function POST(request: Request): Promise<NextResponse> {
  if (!sameOrigin(request)) return fail(403, "Ask from the project page.");
  const body = (await request.json().catch(() => null)) as { slug?: unknown; question?: unknown } | null;
  const slug = validSlug(body?.slug);
  const question = cleanQuestion(body?.question);
  if (!slug) return fail(400, "Unknown project.");
  if (!question) return fail(400, "Ask a question between 3 and 300 characters.");
  if (!process.env.ANTHROPIC_API_KEY) return fail(503, "Asking isn't switched on yet.");

  let who: string;
  let left: number | null = null; // free questions left after this one; null for subscribers
  try {
    const wallet = await currentWallet();
    if (wallet && (await subscribedUntil(wallet))) who = await subscriberId(wallet);
    else {
      who = await askerId(request);
      const a = await allowance(who);
      if (a.blocked) return fail(429, a.blocked, { subscribe: true });
      left = a.left - 1;
    }
  } catch (error) {
    console.error("ask: limit check failed", error);
    return fail(503, "Asking is unavailable right now. Try again in a minute.");
  }

  const p = await getProject(slug);
  if (!p) return fail(404, "Unknown project.");
  const pack = buildAskPack(p);
  let ok = false;
  try {
    const answer = await askClaude(pack, question);
    ok = answer !== null;
    if (!answer) return fail(422, "We couldn't get an answer that cites the evidence correctly. Try asking it another way.");
    const cited = new Set(answer.answer.flatMap((s) => s.evidence_ids));
    const evidence = Object.fromEntries(pack.evidence.filter((e) => cited.has(e.id)).map((e) => [e.id, { key: e.key, kind: e.kind, source: e.source }]));
    return NextResponse.json({ ...answer, evidence, left }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof AskUnavailable) return fail(503, "Asking isn't switched on yet.");
    if (error instanceof Anthropic.RateLimitError) return fail(503, "Too many questions right now. Try again in a minute.");
    if (error instanceof Anthropic.APIError) {
      console.error("ask: model error", error.status, error.message);
      return fail(502, "The model didn't answer. Try again in a minute.");
    }
    console.error("ask: failed", error);
    return fail(500, "Something went wrong answering that.");
  } finally {
    await logAsk(who, slug, ok).catch((error) => console.error("ask: log failed", error));
  }
}
