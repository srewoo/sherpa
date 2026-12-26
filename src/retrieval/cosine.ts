/**
 * Brute-force cosine search (PRD 5.7.2). No ANN index: unnecessary below ~500k
 * chunks. Vectors are stored L2-normalised, so cosine is a dot product and one
 * query is one pass over the packed matrix.
 */

import { dot } from "@/embed/vecmath.js";

export interface Scored {
  readonly id: number;
  readonly score: number;
}

/** Cosine of `query` with each of the `count` rows of `matrix`. */
export function cosineAll(query: Float32Array, matrix: Float32Array, dim: number, count: number): Float32Array {
  const scores = new Float32Array(count);
  for (let i = 0; i < count; i++) scores[i] = dot(matrix, query, i * dim, dim);
  return scores;
}

/**
 * The k best rows, best first. `accept` skips rows before the cut: filtering
 * afterwards would let rows left behind by a refresh use up places that live
 * chunks should have.
 */
export function topK(scores: Float32Array, k: number, accept?: (id: number) => boolean): Scored[] {
  const scored: Scored[] = [];
  scores.forEach((score, id) => {
    if (!accept || accept(id)) scored.push({ id, score });
  });
  return scored.sort((a, b) => b.score - a.score).slice(0, k);
}

export function cosineTopK(
  query: Float32Array,
  matrix: Float32Array,
  dim: number,
  count: number,
  k: number,
): Scored[] {
  return topK(cosineAll(query, matrix, dim, count), k);
}
