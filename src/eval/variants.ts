/** The retrieval configurations the benchmark compares. The first is the baseline. */

import { DEFAULT_RETRIEVE, type RetrieveOptions } from "@/retrieval/retrieve.js";

export interface Variant {
  readonly name: string;
  readonly options: RetrieveOptions;
}

const mix = (dense: number, sparse: number): RetrieveOptions => ({
  ...DEFAULT_RETRIEVE,
  weights: { dense, sparse },
});

export const VARIANTS: readonly Variant[] = [
  { name: "shipped", options: DEFAULT_RETRIEVE },
  { name: "dense-only", options: mix(1, 0) },
  { name: "sparse-only", options: mix(0, 1) },
];
