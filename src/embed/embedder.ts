/**
 * On-device embedding via transformers.js (PRD 5.5.1).
 *
 * Vectors from different models are not comparable, so the model id is recorded
 * on each index and checked before querying.
 *
 * Everything is local. The ONNX runtime and the weights ship inside the
 * extension, because MV3 treats CDN-loaded WASM as remote code and PRD 5.10.1
 * promises zero egress — once installed, embedding makes no network request.
 *
 * Browser-only (no unit test): it loads a real model. The pooling and
 * normalisation it relies on are exercised through vecmath.test.ts.
 */

import { pipeline, env, type FeatureExtractionPipeline } from "@huggingface/transformers";
import { log } from "@/lib/log.js";
import { embedByLength } from "./batching.js";
import { findModel, DEFAULT_EMBEDDING_MODEL_ID, type EmbeddingModelSpec } from "./models.js";

export { DEFAULT_EMBEDDING_MODEL_ID } from "./models.js";

/** Resolve a bundled asset to its chrome-extension:// URL. */
function assetUrl(path: string): string {
  return typeof chrome !== "undefined" && chrome.runtime?.getURL
    ? chrome.runtime.getURL(path)
    : `/${path}`;
}

export interface Embedder {
  readonly dim: number;
  readonly modelId: string;
  /** Embed passages. Returns a flat Float32Array of `texts.length * dim`. */
  embed(texts: readonly string[]): Promise<Float32Array>;
  /** Embed a search query, with whatever phrasing the model expects. */
  embedQuery(text: string): Promise<Float32Array>;
}

/** One cached instance per model, so switching back doesn't reload. */
const cache = new Map<string, Promise<Embedder>>();

/** Read the selected model without importing settings (which imports chrome). */
async function selectedModelId(): Promise<string> {
  if (typeof chrome === "undefined" || !chrome.storage?.local) {
    return DEFAULT_EMBEDDING_MODEL_ID;
  }
  const stored = await chrome.storage.local.get("embeddingModel");
  return (stored["embeddingModel"] as string | undefined) ?? DEFAULT_EMBEDDING_MODEL_ID;
}

/**
 * The embedder for the currently selected model, shared by crawl indexing and
 * query retrieval so the weights load only once (5.5.8).
 */
export async function getEmbedder(modelId?: string): Promise<Embedder> {
  const id = findModel(modelId ?? (await selectedModelId())).id;
  let entry = cache.get(id);
  if (!entry) {
    entry = createEmbedder(findModel(id)).catch((err: unknown) => {
      cache.delete(id);
      throw err;
    });
    cache.set(id, entry);
  }
  return entry;
}

/**
 * Where the bundled weights live.
 *
 * Overridable so the offline eval can load the *same* weights from `public/`
 * in Node. That matters more than it looks: an eval that measures a different
 * model from the one users run is measuring nothing, and the alternative —
 * reimplementing embedding for the harness — is exactly how the two drift.
 */
export interface AssetPaths {
  readonly models: string;
  readonly ort: string;
}

const ORT = "ort-wasm-simd-threaded.asyncify";

/**
 * On the graphics card when there is one that can do 16-bit maths, otherwise on
 * the CPU. A card that turns out not to work falls back rather than failing.
 *
 * The two files are the same model at different precision and give nearly the
 * same vector (cosine 0.997), so an index built on one can be searched on the other.
 */
async function load(spec: EmbeddingModelSpec): Promise<FeatureExtractionPipeline> {
  if (await hasUsableGpu()) {
    try {
      return await pipeline("feature-extraction", spec.id, { device: "webgpu", dtype: "fp16" });
    } catch (error) {
      log.warn("webgpu_unavailable", { error: String(error) });
    }
  }
  return pipeline("feature-extraction", spec.id, { dtype: "q8" });
}

async function hasUsableGpu(): Promise<boolean> {
  const gpu = (globalThis.navigator as { gpu?: GpuLike } | undefined)?.gpu;
  const adapter = await gpu?.requestAdapter().catch(() => null);
  return adapter?.features.has("shader-f16") ?? false;
}

/** The part of WebGPU used here; its types are not in TypeScript's DOM library. */
interface GpuLike {
  requestAdapter(): Promise<{ readonly features: ReadonlySet<string> } | null>;
}

export async function createEmbedder(
  spec: EmbeddingModelSpec,
  assets: AssetPaths = { models: assetUrl("models/"), ort: assetUrl("ort/") },
): Promise<Embedder> {
  // Serve weights from the bundled copy, never from the Hugging Face CDN.
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = assets.models;
  const wasm = env.backends.onnx.wasm;
  if (wasm) {
    // Same for the ONNX runtime itself: transformers.js would otherwise load it
    // from jsdelivr, which MV3 blocks as remote code.
    wasm.wasmPaths = { mjs: `${assets.ort}${ORT}.mjs`, wasm: `${assets.ort}${ORT}.wasm` };
    // Threads need SharedArrayBuffer + COOP/COEP, which extension pages don't have.
    wasm.numThreads = 1;
  }
  // Both caches copy local files: one refuses chrome-extension:// URLs, and the
  // other turns the runtime into a blob: script, which the CSP blocks.
  env.useBrowserCache = false;
  env.useWasmCache = false;

  const extractor = await load(spec);

  const run = async (texts: readonly string[]): Promise<Float32Array> => {
    const out = await extractor(texts as string[], { pooling: spec.pooling, normalize: true });
    return out.data as Float32Array;
  };

  return {
    dim: spec.dim,
    modelId: spec.id,
    embed: (texts) => embedByLength(texts, spec.dim, run),
    embedQuery: (text) => run([spec.queryPrefix + text]),
  };
}
