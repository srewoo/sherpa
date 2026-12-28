/**
 * The embedding model Sherpa ships (PRD 5.5.1).
 *
 * One, because every extra model adds to the package and is a way for an index
 * and its questions to disagree. The larger bge-base won on invented questions,
 * but on 200 real customer questions the two were level (MRR 0.541 against
 * 0.555 for this one) and it takes about four times the work.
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
    id: "Xenova/bge-small-en-v1.5",
    label: "BGE Small EN v1.5",
    description: "Runs entirely on this device.",
    dim: 384,
    pooling: "cls",
    queryPrefix: "Represent this sentence for searching relevant passages: ",
    sizeMB: 33,
  },
];

export const DEFAULT_EMBEDDING_MODEL_ID = EMBEDDING_MODELS[0]!.id;

export function findModel(id: string | undefined): EmbeddingModelSpec {
  return EMBEDDING_MODELS.find((m) => m.id === id) ?? EMBEDDING_MODELS[0]!;
}
