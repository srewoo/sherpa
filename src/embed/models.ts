/**
 * The embedding model Sherpa ships (PRD 5.5.1).
 *
 * One, because every extra model adds to the package and is a way for an index
 * and its questions to disagree. bge-base replaced bge-small because it finds
 * reworded questions more often (hit@3 on the benchmark: 72% against 61% on the
 * tuning questions, 60% against 52% held out). It indexes 3.5 times slower and
 * adds 54 MB to the package. snowflake-arctic-embed-s was level with bge-small.
 *
 * Vectors from different models are not comparable, so an index records which
 * one built it and has to be rebuilt when this changes.
 */

export type PoolingStrategy = "cls" | "mean";

export interface EmbeddingModelSpec {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly dim: number;
  readonly pooling: PoolingStrategy;
  /**
   * Prefix applied to *queries only*. Asymmetric models are trained with an
   * instruction on the query side; prefixing passages too undoes the effect.
   */
  readonly queryPrefix: string;
  /** Approximate on-disk size of the quantised weights. */
  readonly sizeMB: number;
}

export const EMBEDDING_MODELS: readonly EmbeddingModelSpec[] = [
  {
    id: "Xenova/bge-base-en-v1.5",
    label: "BGE Base EN v1.5",
    description: "Runs entirely on this device.",
    dim: 768,
    pooling: "cls",
    queryPrefix: "Represent this sentence for searching relevant passages: ",
    sizeMB: 110,
  },
];

export const DEFAULT_EMBEDDING_MODEL_ID = EMBEDDING_MODELS[0]!.id;

export function findModel(id: string | undefined): EmbeddingModelSpec {
  return EMBEDDING_MODELS.find((m) => m.id === id) ?? EMBEDDING_MODELS[0]!;
}
