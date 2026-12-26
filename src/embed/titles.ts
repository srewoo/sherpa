import type { StoredChunk } from "@/domain/records.js";

interface TextEmbedder {
  readonly dim: number;
  embed(texts: readonly string[]): Promise<Float32Array>;
}

/** Titles are short, so far more of them fit in a batch than passages do. */
const BATCH = 64;

/** Attach each page's title embedding to its first chunk; see `StoredChunk.titleVector`. */
export async function withTitleVectors(
  chunks: readonly StoredChunk[],
  embedder: TextEmbedder,
): Promise<StoredChunk[]> {
  const titles = [...new Set(chunks.filter((c) => c.position === 0).map((c) => c.title))].filter(Boolean);
  const vectors = new Map<string, Float32Array>();
  for (let start = 0; start < titles.length; start += BATCH) {
    const batch = titles.slice(start, start + BATCH);
    const flat = await embedder.embed(batch);
    batch.forEach((t, i) => vectors.set(t, flat.slice(i * embedder.dim, (i + 1) * embedder.dim)));
  }
  return chunks.map((c) => {
    const titleVector = c.position === 0 ? vectors.get(c.title) : undefined;
    return titleVector ? { ...c, titleVector } : c;
  });
}
