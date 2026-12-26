/**
 * The one way an exported corpus becomes a searchable index in an eval.
 *
 * Three harnesses used to do this privately and all three had the same bug:
 * they kept each chunk's exported `vectorId` while appending vectors in array
 * order. `vectorId` *is* the row number, so nearly every chunk was paired with
 * another chunk's vector, and every number those harnesses printed — including
 * the ones the refusal floor was fitted to — described scrambled data.
 *
 * So all of them load through here, on the same `chunksFromExport` an import
 * uses, and `checkSelfRetrieval` proves the pairing before anything is measured.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import type { StoredChunk } from "@/domain/records.js";
import type { Embedder } from "@/embed/embedder.js";
import { cosineTopK } from "@/retrieval/cosine.js";
import { invalidateSession, loadSession, type IndexSession } from "@/retrieval/session.js";
import { bm25Store } from "@/storage/bm25Store.js";
import { chunkStore } from "@/storage/chunks.js";
import { withTitleVectors } from "@/embed/titles.js";
import { openSherpaDb, type SherpaDatabase } from "@/storage/db.js";
import { vectorStore } from "@/storage/vectors.js";

export const ROOT = resolve(dirname(new URL(import.meta.url).pathname), "../..");

/**
 * Embeddings on disk, keyed by the text that was embedded.
 *
 * Not by `contentHash`: that covers the body only, while the vector covers the
 * heading prefix too, so two sections sharing a body shared one wrong vector.
 */
export class VectorCache {
  private readonly file: string;
  private readonly entries: Map<string, Float32Array>;
  private dirty = false;

  constructor(modelId: string, private readonly dim: number) {
    this.file = join(ROOT, ".eval-cache", `${modelId.replace(/\//g, "_")}.v2`);
    this.entries = this.read();
  }

  static key(text: string): string {
    return createHash("sha1").update(text).digest("hex");
  }

  get(text: string): Float32Array | undefined {
    return this.entries.get(VectorCache.key(text));
  }

  set(text: string, vector: Float32Array): void {
    this.entries.set(VectorCache.key(text), vector);
    this.dirty = true;
  }

  save(): void {
    if (!this.dirty) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const keys = [...this.entries.keys()];
    const flat = new Float32Array(keys.length * this.dim);
    keys.forEach((k, i) => flat.set(this.entries.get(k)!, i * this.dim));
    writeFileSync(`${this.file}.json`, JSON.stringify(keys));
    writeFileSync(`${this.file}.bin`, Buffer.from(flat.buffer));
    this.dirty = false;
  }

  private read(): Map<string, Float32Array> {
    if (!existsSync(`${this.file}.json`) || !existsSync(`${this.file}.bin`)) return new Map();
    const keys = JSON.parse(readFileSync(`${this.file}.json`, "utf8")) as string[];
    const raw = readFileSync(`${this.file}.bin`);
    if (raw.byteLength !== keys.length * this.dim * 4) return new Map();
    const flat = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
    return new Map(keys.map((k, i) => [k, flat.slice(i * this.dim, (i + 1) * this.dim)]));
  }
}

export async function embedAll(
  embedder: Embedder,
  texts: readonly string[],
  cache: VectorCache,
): Promise<Float32Array> {
  const out = new Float32Array(texts.length * embedder.dim);
  const todo: number[] = [];
  texts.forEach((text, i) => {
    const hit = cache.get(text);
    if (hit) out.set(hit, i * embedder.dim);
    else todo.push(i);
  });
  if (todo.length === 0) return out;

  // Batches pad to their longest member, so mixing lengths wastes most of the work.
  todo.sort((a, b) => texts[a]!.length - texts[b]!.length);
  process.stdout.write(`  embedding ${todo.length} of ${texts.length} chunks…\n`);
  const BATCH = 16;
  for (let start = 0; start < todo.length; start += BATCH) {
    const slice = todo.slice(start, start + BATCH);
    const flat = await embedder.embed(slice.map((i) => texts[i]!));
    slice.forEach((row, j) => {
      const v = flat.slice(j * embedder.dim, (j + 1) * embedder.dim);
      out.set(v, row * embedder.dim);
      cache.set(texts[row]!, v);
    });
    if (start > 0 && start % (BATCH * 50) === 0) {
      process.stdout.write(`    ${start}/${todo.length}\n`);
      cache.save();
    }
  }
  cache.save();
  return out;
}

export interface EvalIndex {
  readonly db: SherpaDatabase;
  readonly indexId: string;
  readonly chunks: readonly StoredChunk[];
  readonly session: IndexSession;
}

export async function seedIndex(
  plain: readonly StoredChunk[],
  indexId: string,
  embedder: Embedder,
  cache: VectorCache,
): Promise<EvalIndex> {
  const chunks = await withTitleVectors(plain, {
    dim: embedder.dim,
    embed: (texts) => embedAll(embedder, texts, cache),
  });
  const db = await openSherpaDb(`eval-${indexId}`);
  const vectors = await embedAll(embedder, chunks.map((c) => c.text), cache);
  await vectorStore.append(db, indexId, vectors, embedder.dim);
  await chunkStore.putBatch(db, chunks);
  await bm25Store.build(
    db,
    indexId,
    chunks.map((c) => ({ id: c.vectorId, title: c.title, section: c.headingPath, content: c.body })),
  );
  invalidateSession(indexId);
  const index = { db, indexId, chunks, session: await loadSession(db, indexId) };
  await checkSelfRetrieval(index, embedder);
  return index;
}

/**
 * Embed a sample of chunks afresh and require each to find its own text first.
 *
 * Compares text rather than id because identical passages legitimately tie.
 * Embeds rather than reading the store, because a scrambled store agrees with
 * itself perfectly.
 */
export async function checkSelfRetrieval(
  index: Pick<EvalIndex, "chunks" | "session">,
  embedder: Pick<Embedder, "embed">,
  sampleSize = 25,
): Promise<void> {
  const { chunks, session } = index;
  const { data, dim, count } = session.vectors;
  if (count !== chunks.length) {
    throw new Error(`eval index is misaligned: ${count} vectors for ${chunks.length} chunks`);
  }
  const step = Math.max(1, Math.floor(chunks.length / sampleSize));
  let tried = 0;
  let missed = 0;
  for (let i = 0; i < chunks.length; i += step) {
    const chunk = chunks[i]!;
    const q = (await embedder.embed([chunk.text])).slice(0, dim);
    const [top] = cosineTopK(q, data, dim, count, 1);
    const own = data.subarray(chunk.vectorId * dim, (chunk.vectorId + 1) * dim);
    const ownScore = own.reduce((sum, x, d) => sum + x * q[d]!, 0);
    tried += 1;
    // Quantised inference varies slightly with batch padding, hence a tolerance.
    if (!top || ownScore < top.score - 0.02) missed += 1;
  }
  if (missed > tried * 0.05) {
    throw new Error(`eval index is misaligned: ${missed} of ${tried} chunks do not retrieve themselves`);
  }
}
