/**
 * Reclaim vector rows whose chunk is gone.
 *
 * Re-indexing a page deletes its chunks and appends new ones, but a vector's id
 * is its row number, so the old rows cannot simply be removed. Left alone they
 * pile up on every refresh: one exported index had reached row 26,786 for 8,203
 * live chunks. This rewrites both stores with rows numbered from zero.
 */

import type { StoredChunk } from "@/domain/records.js";
import type { SherpaDatabase } from "./db.js";
import { SHARD_VECTORS } from "./schema.js";
import { chunkStore } from "./chunks.js";
import { vectorStore } from "./vectors.js";

/**
 * Returns how many dead rows were removed.
 *
 * One transaction covers everything, including dropping the sparse index: its
 * postings name the old ids, so surviving a crash here would match wrong text.
 */
export async function compactIndex(db: SherpaDatabase, indexId: string): Promise<number> {
  const [rows, live] = await Promise.all([
    vectorStore.count(db, indexId),
    chunkStore.countByIndex(db, indexId),
  ]);
  if (rows === live) return 0;

  const [{ data, dim, count }, stored] = await Promise.all([
    vectorStore.load(db, indexId),
    chunkStore.listByIndex(db, indexId),
  ]);
  // A chunk pointing past the last row has no vector and can never be scored.
  const chunks = stored.filter((c) => c.vectorId < count).sort((a, b) => a.vectorId - b.vectorId);

  const packed = new Float32Array(chunks.length * dim);
  const renumbered: StoredChunk[] = chunks.map((c, row) => {
    packed.set(data.subarray(c.vectorId * dim, (c.vectorId + 1) * dim), row * dim);
    return { ...c, vectorId: row };
  });

  const tx = db.transaction(["vectors", "chunks", "bm25"], "readwrite");
  const whole = IDBKeyRange.bound([indexId, 0], [indexId, Number.MAX_SAFE_INTEGER]);
  await tx.objectStore("vectors").delete(whole);
  await tx.objectStore("chunks").delete(whole);
  await tx.objectStore("bm25").delete(indexId);
  for (let start = 0, shard = 0; start < chunks.length; start += SHARD_VECTORS, shard += 1) {
    const n = Math.min(SHARD_VECTORS, chunks.length - start);
    const slice = packed.slice(start * dim, (start + n) * dim);
    await tx.objectStore("vectors").put({ indexId, shard, dim, count: n, data: slice.buffer });
  }
  for (const c of renumbered) await tx.objectStore("chunks").put(c);
  await tx.done;

  return count - chunks.length;
}
