/**
 * Score fusion for hybrid retrieval (PRD 5.7.1).
 *
 * Reciprocal Rank Fusion — what this replaces — combines by *position* and
 * discards magnitude, so a runaway best match and a marginal one both come out
 * near 1/(60+rank). That left no usable confidence signal, which forced the
 * refusal floor (5.8.8) onto raw cosine: a scale that shifts with the embedding
 * model and produced figures no user could interpret.
 *
 * Instead each retriever's scores are min-max normalised to 0–1 and combined as
 * a weighted mean. That orders results within one query and says nothing across
 * queries: the best hit is always near 1, so refusal uses cosine instead.
 */

export interface ScoredId {
  readonly id: number;
  readonly score: number;
}

export interface RetrieverResults {
  readonly results: readonly ScoredId[];
  /** Relative influence on the fused score. */
  readonly weight: number;
}

export interface Weights {
  readonly dense: number;
  readonly sparse: number;
}

/**
 * Keywords add nothing measurable to the benchmark's questions, so they get a
 * small say, for product terms the embedder has never seen. Exact codes do not
 * depend on this; see `withCodes` in retrieve.ts.
 */
export const DEFAULT_WEIGHTS: Weights = { dense: 0.85, sparse: 0.15 };

/**
 * Scale scores to 0–1. A list whose scores are all equal normalises to 1: it
 * expresses no preference, so every member should carry that retriever's full
 * weight rather than none of it.
 */
export function minMaxNormalise(results: readonly ScoredId[]): Map<number, number> {
  const out = new Map<number, number>();
  if (results.length === 0) return out;

  let min = Infinity;
  let max = -Infinity;
  for (const { score } of results) {
    if (score < min) min = score;
    if (score > max) max = score;
  }

  const range = max - min;
  for (const { id, score } of results) {
    out.set(id, range === 0 ? 1 : (score - min) / range);
  }
  return out;
}

export interface FusedScore {
  readonly id: number;
  /** Weighted mean of the normalised scores, 0–1. */
  readonly confidence: number;
}

/**
 * Fuse any number of retrievers into one ranked list.
 *
 * A document missing from one retriever scores 0 there rather than being
 * dropped — the divisor is the total weight across all retrievers, not just the
 * ones that found it. Otherwise a chunk found by BM25 alone would score the
 * same as one both retrievers agreed on, which is precisely the agreement
 * signal hybrid retrieval exists to capture.
 */
export function weightedFusion(retrievers: readonly RetrieverResults[]): FusedScore[] {
  const totalWeight = retrievers.reduce((sum, r) => sum + r.weight, 0);
  if (totalWeight === 0) return [];

  const accumulated = new Map<number, number>();
  for (const retriever of retrievers) {
    const normalised = minMaxNormalise(retriever.results);
    for (const [id, score] of normalised) {
      accumulated.set(id, (accumulated.get(id) ?? 0) + score * retriever.weight);
    }
  }

  return [...accumulated.entries()]
    .map(([id, weighted]) => ({ id, confidence: weighted / totalWeight }))
    .sort((a, b) => b.confidence - a.confidence);
}
