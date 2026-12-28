/**
 * How likely is it that this index answers this question?
 *
 * Two signals: how close the best passage is, and how much of what the question
 * is about the best passages mention. They replace a cosine floor measured per
 * index, which refused about 60% of the benchmark's answerable questions because
 * it was set from page titles, and people do not phrase questions like titles.
 *
 * The weights are a logistic fit on the benchmark's tuning questions, 200 of
 * them from real customers, plus fifteen commercial ones per site that help centres rarely cover. Holding out
 * one site at a time, it told answerable from unanswerable with an AUC of 0.96.
 * Refit after changing the embedding model: `similarity` is on that model's scale.
 */

import type { StoredChunk } from "@/domain/records.js";
import { contentStems, stems } from "./terms.js";

const WEIGHTS = { similarity: 49.79, coverage: 1.25, bias: -36.18 } as const;

/**
 * For a question naming a code that is in the index. The passage holding it is
 * the documentation for it, however unlike a question it reads: before this rule
 * 45% of such lookups were declined.
 */
export const CODE_FOUND = 0.65;

/** Best-matching chunks whose text counts as "what was found". */
export const EVIDENCE_CHUNKS = 8;

export interface CorpusTerms {
  readonly size: number;
  /** Chunks containing any word with this stem. */
  frequency(stem: string): number;
}

/** Share of the question's subject found in the passages, rarer words counting more. */
export function coverage(
  question: string,
  passages: readonly Pick<StoredChunk, "title" | "headingPath" | "body">[],
  corpus: CorpusTerms,
): number {
  const wanted = contentStems(question);
  const found = stems(passages.map((p) => `${p.title} ${p.headingPath} ${p.body}`).join(" "));
  let total = 0;
  let covered = 0;
  for (const term of wanted) {
    const weight = Math.log(1 + (corpus.size + 0.5) / (corpus.frequency(term) + 0.5));
    total += weight;
    if (found.has(term)) covered += weight;
  }
  return total === 0 ? 0 : covered / total;
}

/** 0 to 1. `similarity` is the best absolute cosine. */
export function answerability(similarity: number, covered: number): number {
  const logit = WEIGHTS.similarity * similarity + WEIGHTS.coverage * covered + WEIGHTS.bias;
  return 1 / (1 + Math.exp(-logit));
}
