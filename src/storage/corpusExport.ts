/**
 * A crawled index, exported so the eval can run against it outside the browser.
 *
 * The index lives in IndexedDB inside the extension, which is exactly where an
 * offline harness cannot reach it. Rather than reimplement crawling in Node —
 * which would measure a *different* corpus from the one users query, and drift
 * from it — the extension writes its chunks out and the harness reads them in.
 *
 * Vectors travel along when the caller supplies them, packed to one byte per
 * dimension, so a colleague can import an index in seconds instead of
 * re-embedding it. They are only usable with the model that made them; anything
 * else, including the eval harness, recomputes from the text.
 */

/**
 * Moved here from `src/eval/`.
 *
 * It reads as eval infrastructure and is not: three shipping code paths depend
 * on it — the options page's export button, the offscreen import job, and the
 * message handler that starts one. Leaving it under `eval/` meant production
 * imported the eval harness, which pulls fixtures toward the bundle and, worse,
 * lets the thing being measured and the thing doing the measuring share a
 * module. The eval still uses it, from here, which is the right direction.
 */

import { z } from "zod";
import { INDEX_FORMAT, type IndexMeta, type StoredChunk } from "@/domain/records.js";
import { chunkPage, DEFAULT_CHUNK_OPTIONS, embeddedText, estimateTokens } from "@/lib/chunk.js";
import { packVectors } from "@/embed/quantize.js";
import { crawlConfigSchema } from "@/domain/config.js";

export const exportedChunkSchema = z.object({
  vectorId: z.number().int(),
  /** The embedded form: breadcrumb + heading prefix + body. */
  text: z.string(),
  /** What a reader sees, and what coverage is measured against. */
  body: z.string(),
  url: z.string(),
  headingPath: z.string(),
  title: z.string(),
  position: z.number().int(),
  contentHash: z.string(),
});

export const corpusExportSchema = z.object({
  /** Schema version of the export itself, so an old file fails loudly. */
  version: z.literal(1),
  indexId: z.string(),
  host: z.string(),
  root: z.string(),
  /** The model that built the index this came from — provenance, not a constraint. */
  embeddingModel: z.string().optional(),
  /** `INDEX_FORMAT` of the exporting index; absent means 1. */
  format: z.number().int().optional(),
  /**
   * The crawl config, so an imported index can be refreshed later rather than
   * being a dead snapshot. Optional because exports written before this existed
   * are still valid — import synthesises a config from `root` when it's absent.
   */
  config: crawlConfigSchema.optional(),
  exportedAt: z.number(),
  pageCount: z.number().int(),
  chunks: z.array(exportedChunkSchema),
  /** One row per entry of `chunks`, in that order, made by `embeddingModel`. */
  vectors: z
    .object({ dim: z.number().int().positive(), scale: z.number().positive(), data: z.string() })
    .optional(),
});

export type ExportedChunk = z.infer<typeof exportedChunkSchema>;
export type CorpusExport = z.infer<typeof corpusExportSchema>;

export const CORPUS_EXPORT_VERSION = 1;

/** Parse an export, failing with a message that says what's wrong. */
export function parseCorpusExport(json: unknown): CorpusExport {
  const parsed = corpusExportSchema.safeParse(json);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 5)
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    throw new Error(`not a Sherpa corpus export — ${issues}`);
  }
  return parsed.data;
}

/**
 * Build an export from a live index. Pure, so the shape is testable without a
 * browser — the page supplies the rows it read from IndexedDB.
 */
export function buildCorpusExport(
  meta: IndexMeta,
  chunks: readonly StoredChunk[],
  now: number,
  vectors?: { readonly data: Float32Array; readonly dim: number },
): CorpusExport {
  // Position order per page, so an export diffs cleanly across re-crawls
  // instead of reshuffling every time chunk ids are reassigned.
  const ordered = [...chunks].sort((a, b) => a.url.localeCompare(b.url) || a.position - b.position);
  return {
    version: CORPUS_EXPORT_VERSION,
    indexId: meta.id,
    host: meta.host,
    root: meta.root,
    ...(meta.embeddingModel ? { embeddingModel: meta.embeddingModel } : {}),
    ...(meta.format ? { format: meta.format } : {}),
    ...(meta.config ? { config: meta.config } : {}),
    exportedAt: now,
    pageCount: meta.pageCount,
    chunks: ordered.map((c) => ({
      vectorId: c.vectorId,
      text: c.text,
      body: c.body,
      url: c.url,
      headingPath: c.headingPath,
      title: c.title,
      position: c.position,
      contentHash: c.contentHash,
    })),
    ...(vectors && vectors.dim > 0
      ? { vectors: packVectors(rowsFor(ordered, vectors), vectors.dim) }
      : {}),
  };
}

/** Pick out each chunk's row: the store may also hold rows whose chunk is gone. */
function rowsFor(
  chunks: readonly StoredChunk[],
  { data, dim }: { readonly data: Float32Array; readonly dim: number },
): Float32Array {
  const out = new Float32Array(chunks.length * dim);
  chunks.forEach((c, i) => out.set(data.subarray(c.vectorId * dim, (c.vectorId + 1) * dim), i * dim));
  return out;
}

/**
 * An export's chunks, ready to store under `indexId`.
 *
 * Rows are numbered from zero, because a `vectorId` is a position in the vector
 * store and the exporting index may have reached any number. An export from an
 * older format is brought up to date on the way: oversized chunks are split and
 * the text to embed is rebuilt with the page title.
 */
export function chunksFromExport(corpus: CorpusExport, indexId: string): StoredChunk[] {
  const current = (corpus.format ?? 1) >= INDEX_FORMAT;
  const pieces = current ? corpus.chunks : corpus.chunks.flatMap(modernise);
  let page = "";
  let position = -1;
  return pieces.map((c, row) => {
    position = c.url === page ? position + 1 : 0;
    page = c.url;
    return { ...c, indexId, vectorId: row, anchor: undefined, position };
  });
}

function modernise(chunk: ExportedChunk): ExportedChunk[] {
  const bodies =
    estimateTokens(chunk.body) <= DEFAULT_CHUNK_OPTIONS.maxTokens
      ? [chunk.body]
      : chunkPage([{ type: blockTypeOf(chunk.body), text: chunk.body }], {
          title: chunk.title,
          breadcrumb: [],
        }).map((d) => d.body);
  return bodies.map((body) => ({
    ...chunk,
    body,
    text: embeddedText(chunk.title, chunk.headingPath, body),
  }));
}

/** Exports keep a chunk's text but not the kind of block it came from. */
function blockTypeOf(body: string): "table" | "list" | "paragraph" {
  if (/^\|.*\|$/m.test(body)) return "table";
  return body.includes("\n") ? "list" : "paragraph";
}

/** Every distinct article URL in the corpus, for sanity-checking question labels. */
export function articleUrls(corpus: CorpusExport): string[] {
  return [...new Set(corpus.chunks.map((c) => c.url))];
}
