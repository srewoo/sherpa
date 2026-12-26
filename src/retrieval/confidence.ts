/**
 * What to do with a retrieval's confidence (PRD 5.8.8).
 *
 *   confident  answer plainly
 *   uncertain  answer, and say the match wasn't strong
 *   refuse     don't answer; show the nearest pages instead
 *
 * The middle band exists because no single cut is right: a hedge with a citation
 * serves the reader better than either a confident wrong answer or a refusal on
 * content that was there.
 */

import type { ConfidenceFloors } from "@/domain/retrieval.js";

export type Certainty = "confident" | "uncertain";

export type ScoreVerdict =
  | { readonly kind: "answer"; readonly certainty: Certainty }
  | { readonly kind: "refuse" };

export type { ConfidenceFloors };

/**
 * Chosen on the benchmark's tuning questions, one site held out at a time: below
 * 0.45 lay 13% of answerable questions and 86% of unanswerable ones, and from
 * 0.65 up, 78% and 9%.
 */
export const DEFAULT_FLOORS: ConfidenceFloors = { refuse: 0.45, confident: 0.65 };

export function verdictFor(
  confidence: number,
  hasResults: boolean,
  floors: ConfidenceFloors = DEFAULT_FLOORS,
): ScoreVerdict {
  if (!hasResults || confidence < floors.refuse) return { kind: "refuse" };
  return { kind: "answer", certainty: confidence >= floors.confident ? "confident" : "uncertain" };
}

/**
 * The verdict when the embedder never ran. Confidence is built on cosine, so
 * there is none; a keyword match is still worth showing, hedged.
 */
export function verdictWithoutDense(hasResults: boolean): ScoreVerdict {
  return hasResults ? { kind: "answer", certainty: "uncertain" } : { kind: "refuse" };
}
