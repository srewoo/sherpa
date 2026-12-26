/**
 * Hybrid retrieval (PRD 5.7).
 *
 * Dense cosine and field-weighted BM25 each produce a ranked list; both are
 * min-max normalised and combined as a weighted mean, which orders results far
 * better than rank-only fusion. Chunks are then assembled into articles with
 * their neighbours, so an answer cites documents rather than fragments.
 *
 * Ranking and deciding are kept apart: the fused score orders results within one
 * query, and `RetrieveResult.confidence` says whether to answer at all.
 *
 * Index data comes from a cached session rather than IndexedDB reads per query
 * — that is what keeps p95 inside the 150 ms budget at 15k chunks (5.7.6). The
 * embedder and session are injected so this is testable without a browser.
 */

import type { RetrievedArticle, RetrieveResult } from "@/domain/retrieval.js";
import type { SherpaDatabase } from "@/storage/db.js";
import type { StoredChunk } from "@/domain/records.js";
import { normalizeInPlace, dot } from "@/embed/vecmath.js";
import { cosineAll, topK } from "./cosine.js";
import { identifiers } from "./bm25.js";
import { loadSession, type IndexSession } from "./session.js";
import { weightedFusion, DEFAULT_WEIGHTS, type FusedScore, type Weights } from "./fusion.js";
import { assembleArticles, DEFAULT_ASSEMBLE, type AssembleOptions, type ScoredChunk } from "./articles.js";
import { answerability, CODE_FOUND, coverage, EVIDENCE_CHUNKS } from "./evidence.js";
import { withoutProductName } from "./productName.js";
import { log } from "@/lib/log.js";

export interface Embedderish {
  readonly dim: number;
  embed(texts: readonly string[]): Promise<Float32Array>;
  /** Some models want queries phrased differently from passages. */
  embedQuery?(text: string): Promise<Float32Array>;
}

export interface RetrieveDeps {
  readonly db: SherpaDatabase;
  readonly indexId: string;
  readonly embedder: Embedderish;
  /** Prebuilt session; loaded from the per-index cache when omitted. */
  readonly session?: IndexSession;
  /**
   * Restrict results to a single page.
   *
   * Set when the user picked a refinement chip, so it filters rather than
   * nudges: they named the document. It also makes the pick terminal: one page cannot
   * scatter, so `chooseRefinements` returns nothing and the old ask-again loop
   * has no state to re-enter.
   */
  readonly focusUrl?: string;
}

export interface RetrieveOptions {
  /** Candidates drawn from each retriever before fusion. */
  readonly topK: number;
  readonly assemble: AssembleOptions;
  readonly weights: Weights;
  /**
   * How much of the dense score is the page title's similarity. A clear gain with
   * bge-small, a small and uncertain one (+0.017 MRR) with bge-base.
   */
  readonly titleWeight: number;
}

export const DEFAULT_RETRIEVE: RetrieveOptions = {
  topK: 30,
  assemble: DEFAULT_ASSEMBLE,
  weights: DEFAULT_WEIGHTS,
  titleWeight: 0.1,
};

/**
 * Re-exported from `domain/retrieval.ts`, where it is declared.
 *
 * It moved to break the last real import cycle: `cache.ts` needs the shape to
 * describe what it caches, `session.ts` needs the cache, and `retrieve.ts`
 * needs the session — so declaring the shape here made the three mutually
 * dependent for the sake of one type. A result shape is domain vocabulary; the
 * retrieval that produces one stays here.
 */
export type { RetrieveResult };

/**
 * Every chunk of one page, ranked ones first.
 *
 * A pick is an explicit instruction to read *this document*, so the page is
 * always returned in full even where retrieval only surfaced part of it —
 * otherwise the answer is drawn from whichever fragments happened to match the
 * chip's wording rather than from the page the user chose.
 */
function scopeToPage(
  ranked: readonly ScoredChunk[],
  pageChunks: readonly StoredChunk[] | undefined,
  similarityOf: (vectorId: number) => number | undefined,
): ScoredChunk[] {
  // No such page in this index — a stale URL costs the scoping, not the answer.
  if (!pageChunks || pageChunks.length === 0) return [...ranked];

  const byVectorId = new Map(ranked.map((r) => [r.chunk.vectorId, r]));
  const scored = pageChunks
    .filter((c) => byVectorId.has(c.vectorId))
    .map((c) => byVectorId.get(c.vectorId) as ScoredChunk)
    .sort((a, b) => b.rankScore - a.rankScore);

  const rest: ScoredChunk[] = pageChunks
    .filter((c) => !byVectorId.has(c.vectorId))
    .map((chunk) => ({
      chunk,
      // Below anything the retrievers ranked, so it never displaces a real hit.
      rankScore: 0,
      // Measured, never assumed — `topScore` and the source card read this.
      similarity: similarityOf(chunk.vectorId),
      // Neither retriever surfaced these, and saying so is the honest answer.
      denseRank: undefined,
      sparseRank: undefined,
    }));

  return [...scored, ...rest];
}

function rankMap(ids: readonly number[]): Map<number, number> {
  const m = new Map<number, number>();
  ids.forEach((id, i) => m.set(id, i));
  return m;
}

/**
 * Put passages containing a code the question names ahead of the rest.
 *
 * "MEETING_LOCKED" reads to the embedder as something about meetings, while the
 * keyword index knows exactly which pages it is on. Scores stay within 0 to 1.
 */
function codesFirst(fused: readonly FusedScore[], withCode: ReadonlySet<number>): readonly FusedScore[] {
  if (withCode.size === 0) return fused;
  const scores = new Map(fused.map((f) => [f.id, f.confidence]));
  const ids = new Set([...scores.keys(), ...withCode]);
  return [...ids]
    .map((id) => ({ id, confidence: ((scores.get(id) ?? 0) + (withCode.has(id) ? 1 : 0)) / 2 }))
    // A page with the code beats one without even when their scores tie at half.
    .sort((a, b) => b.confidence - a.confidence || Number(withCode.has(b.id)) - Number(withCode.has(a.id)));
}

/** Blend each passage's cosine with its page title's. Pages without one keep theirs. */
function withTitles(
  cosines: Float32Array,
  query: Float32Array,
  session: IndexSession,
  weight: number,
): Float32Array {
  const blended = cosines.slice();
  for (const page of session.byUrl.values()) {
    const title = page[0]?.titleVector;
    if (!title) continue;
    const similarity = dot(title, query);
    for (const { vectorId } of page) {
      blended[vectorId] = (1 - weight) * cosines[vectorId]! + weight * similarity;
    }
  }
  return blended;
}

export async function retrieve(
  deps: RetrieveDeps,
  question: string,
  options: RetrieveOptions = DEFAULT_RETRIEVE,
): Promise<RetrieveResult> {
  const session = deps.session ?? (await loadSession(deps.db, deps.indexId));
  const { data, dim, count } = session.vectors;
  if (count === 0) return { articles: [], topScore: 0, confidence: 0, denseAvailable: true };
  const query = withoutProductName(question, session.productName);

  /**
   * Embedding can fail for reasons that have nothing to do with the query:
   * Chrome evicts the model under disk pressure, the WASM backend fails to
   * compile, an index was built by a different model. Any of those used to
   * throw straight out of `retrieve` and take the whole search with it —
   * a keyword search that would have worked fine never ran.
   */
  let q: Float32Array | null = null;
  try {
    const embedded = deps.embedder.embedQuery
      ? await deps.embedder.embedQuery(query)
      : await deps.embedder.embed([query]);
    q = embedded.slice(0, dim);
    normalizeInPlace(q);
  } catch (error) {
    log.warn("dense_unavailable_keyword_fallback", { error: String(error) });
  }

  const isLive = (id: number): boolean => session.byId.has(id);
  const cosines = q ? cosineAll(q, data, dim, count) : new Float32Array(0);
  const dense = q
    ? topK(withTitles(cosines, q, session, options.titleWeight), options.topK, isLive)
    : [];

  const sparse = session.bm25.search(query, options.topK);

  const withCode = new Set(identifiers(query).flatMap((code) => session.bm25.containing(code)));
  const fused = codesFirst(
    weightedFusion([
      { results: dense, weight: options.weights.dense },
      { results: sparse, weight: options.weights.sparse },
    ]),
    withCode,
  );

  const denseRanks = rankMap(dense.map((d) => d.id));
  const sparseRanks = rankMap(sparse.map((s) => s.id));

  // The passage's own cosine, without the title's share. Undefined without a
  // query vector: there is nothing to measure, and the caller skips the bands.
  const similarityOf = (vectorId: number): number | undefined => cosines[vectorId];

  const ranked: ScoredChunk[] = [];
  for (const { id, confidence } of fused) {
    const chunk = session.byId.get(id);
    if (!chunk) continue;

    ranked.push({
      chunk,
      rankScore: confidence,
      similarity: similarityOf(id),
      denseRank: denseRanks.get(id),
      sparseRank: sparseRanks.get(id),
    });
  }
  /**
   * Scope to the chosen page, if there is one.
   *
   * Taken from the index (`session.byUrl`) rather than by filtering the ranked
   * candidates. Filtering looks equivalent and isn't: `ranked` is the *fused
   * top-k*, so a page whose chunks didn't make that cut would silently fall back
   * to unscoped results — the user picks one document and is answered from a
   * different one, believing they scoped. Reading the page directly means a
   * pick always returns the page that was picked.
   *
   * Chunks already ranked keep their scores and order; the rest are appended in
   * document order so the whole page is available to the generator.
   */
  const scoped = deps.focusUrl
    ? scopeToPage(ranked, session.byUrl.get(deps.focusUrl), similarityOf)
    : ranked;

  const articles = assembleArticles(scoped, session.byUrl, options.assemble);
  const topScore = articles.reduce((best, a) => Math.max(best, a.similarity ?? 0), 0);
  const closest = topK(cosines, EVIDENCE_CHUNKS, isLive);
  const passages = closest.map((c) => session.byId.get(c.id)!);
  const judged = closest[0]
    ? answerability(closest[0].score, coverage(query, passages, session.bm25))
    : 0;
  const confidence = withCode.size > 0 ? Math.max(judged, CODE_FOUND) : judged;
  return { articles, topScore, confidence, denseAvailable: q !== null };
}
