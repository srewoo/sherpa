/**
 * Tier 0: search results (PRD 5.8.1). No model, so it does not claim to answer:
 * it shows the passage that matched on each of the best pages. Works on every
 * machine and streams like the model tiers, so the panel treats it the same.
 */

import type { AnswerChunk, AnswerGenerator, AnswerRequest, TierAvailability } from "@/domain/generator.js";
import type { RetrievedArticle, RetrievedChunk } from "@/domain/retrieval.js";
import { EXTRACTIVE_PACK } from "./context.js";

/** Long enough for a short procedure, short enough to scan several of. */
const EXCERPT_CHARS = 480;

/**
 * The passage that matched, in the page's own words and order.
 *
 * Picking the best-scoring sentences instead lost the numbered steps around
 * them, which on a help page are usually the answer.
 */
export function excerptOf(article: RetrievedArticle): string {
  const matched = article.chunks.filter((c) => !c.viaNeighbour);
  const best = matched.reduce<RetrievedChunk | undefined>(
    (top, c) => (!top || (c.similarity ?? c.score) > (top.similarity ?? top.score) ? c : top),
    undefined,
  );
  const text = (best?.body ?? article.body).trim();
  if (text.length <= EXCERPT_CHARS) return text;
  const cut = text.slice(0, EXCERPT_CHARS);
  const end = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(". ") + 1);
  return `${cut.slice(0, end > EXCERPT_CHARS / 2 ? end : cut.lastIndexOf(" ")).trimEnd()} …`;
}

export class ExtractiveGenerator implements AnswerGenerator {
  readonly tier = "extractive" as const;
  readonly pack = EXTRACTIVE_PACK;

  availability(): Promise<TierAvailability> {
    return Promise.resolve({ tier: this.tier, state: "available" });
  }

  async *answer(req: AnswerRequest): AsyncIterable<AnswerChunk> {
    const direct = req.context;
    if (direct.length === 0) {
      yield { delta: "I don't have that in this index." };
      return;
    }
    yield { delta: "These pages match your question best:\n\n" };
    for (let i = 0; i < direct.length; i++) {
      const article = direct[i]!;
      yield { delta: `**${article.title || article.headingPath}** [${i + 1}]\n${excerptOf(article)}\n\n` };
    }
  }
}
