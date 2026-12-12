/**
 * The Claude call behind "Ask about this project". The rules and the project's evidence go in the
 * system prompt (cached, so repeat questions on one project cost less); the question is the user
 * message. The answer is validated (lib/ask.ts) and, if it breaks a rule, sent back once with the
 * errors to fix.
 */
import Anthropic from "@anthropic-ai/sdk";
import { ASK_SCHEMA, ASK_SYSTEM, type AskAnswer, type AskPack, validateAnswer } from "./ask";

const MODEL = process.env.ASK_MODEL || "claude-opus-5-5";
const RETRIES = 1;

export class AskUnavailable extends Error {}

/** The answer, or null when the model's output kept breaking the rules (never shown unchecked). */
export async function askClaude(pack: AskPack, question: string): Promise<AskAnswer | null> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new AskUnavailable("ANTHROPIC_API_KEY is not set");
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: 60_000 });
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: `Question: ${question}` }];
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    const resp = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: [
        { type: "text", text: ASK_SYSTEM },
        { type: "text", text: `Project evidence:\n${JSON.stringify(pack)}`, cache_control: { type: "ephemeral" } },
      ],
      output_config: { effort: "low", format: { type: "json_schema", schema: ASK_SCHEMA as unknown as Record<string, unknown> } },
      messages,
    });
    if (resp.stop_reason === "refusal") return null;
    const text = resp.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    if (resp.stop_reason !== "max_tokens") {
      const { answer, errors } = validateAnswer(text, pack);
      if (answer) return answer;
      messages.push(
        { role: "assistant", content: text || "(empty)" },
        { role: "user", content: `That answer broke the rules:\n- ${errors.slice(0, 10).join("\n- ")}\nReturn the full corrected JSON.` },
      );
    } else {
      messages.push({ role: "assistant", content: text || "(empty)" }, { role: "user", content: "The answer was cut off. Answer again, shorter." });
    }
  }
  return null;
}
