/**
 * Incremental recrawl decision (PRD 5.6.5). Only changed pages are re-embedded.
 * We always fetch the page (crawling as the user), but skip the expensive
 * extract+embed when the content is unchanged. ETag / Last-Modified short-circuit
 * when the server provides them; the content hash is the authoritative fallback.
 *
 * That hash covers the extracted text, not the HTML. Pages carry nonces, build
 * ids and timestamps, so the HTML differs on nearly every fetch and hashing it
 * re-embedded whole sites whose documentation had not changed.
 */

export interface PageVersion {
  readonly etag: string | undefined;
  readonly lastmod: string | undefined;
  readonly htmlHash: string;
  /** Hash of the extracted text; see `StoredPage.textHash`. */
  readonly textHash?: string;
}

/** True when the fetched page differs from what's already indexed. */
export function shouldReindex(stored: PageVersion | undefined, fetched: PageVersion): boolean {
  if (!stored) return true; // new page
  // Validators can only prove a page is unchanged. A new ETag often means a new
  // build of the same text, so a mismatch falls through to the hash.
  if (stored.etag && stored.etag === fetched.etag) return false;
  if (!fetched.etag && stored.lastmod && stored.lastmod === fetched.lastmod) return false;
  if (stored.textHash && fetched.textHash) return stored.textHash !== fetched.textHash;
  return stored.htmlHash !== fetched.htmlHash;
}

/**
 * Does the sparse index need rebuilding after a crawl?
 *
 * The BM25 blob is derived entirely from the stored chunks, so if an
 * incremental pass re-indexed nothing — every page answered 304 or hashed
 * identical — the existing blob is still exactly correct. Rebuilding it means
 * re-tokenising every chunk in the index and writing several MB back to disk to
 * produce a byte-identical result.
 *
 * A first crawl or a full rebuild always builds, since there is nothing to
 * reuse.
 */
export function shouldRebuildSparseIndex(incremental: boolean, pagesReindexed: number): boolean {
  return !incremental || pagesReindexed > 0;
}
