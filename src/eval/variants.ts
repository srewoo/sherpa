/** The retrieval configurations the benchmark compares. The first is the baseline. */

import { DEFAULT_RETRIEVE, type RetrieveOptions } from "@/retrieval/retrieve.js";

export interface Variant {
  readonly name: string;
  readonly options: RetrieveOptions;
  /** Search with the model's wording too, as users with their own key do. */
  readonly worded?: boolean;
}

const mix = (dense: number, sparse: number): RetrieveOptions => ({
  ...DEFAULT_RETRIEVE,
  weights: { dense, sparse },
});

export const VARIANTS: readonly Variant[] = [
  { name: "shipped", options: DEFAULT_RETRIEVE },
  { name: "shipped, own key", options: DEFAULT_RETRIEVE, worded: true },
  { name: "dense-only", options: mix(1, 0) },
  { name: "sparse-only", options: mix(0, 1) },
];
