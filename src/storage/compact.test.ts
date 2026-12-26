import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import type { StoredChunk } from "@/domain/records.js";
import { loadSession, invalidateSession } from "@/retrieval/session.js";
import { retrieve } from "@/retrieval/retrieve.js";
import { bm25Store } from "./bm25Store.js";
import { chunkStore } from "./chunks.js";
import { compactIndex } from "./compact.js";
import { openSherpaDb, type SherpaDatabase } from "./db.js";
import { vectorStore } from "./vectors.js";

const ID = "site";
let db: SherpaDatabase;
let n = 0;

const chunk = (vectorId: number, url: string): StoredChunk => ({
  indexId: ID,
  vectorId,
  text: url,
  body: url,
  url,
  anchor: undefined,
  headingPath: "",
  position: 0,
  title: url,
  contentHash: url,
});

/** Row i points along axis i, so a chunk's vector identifies it. */
const axis = (i: number): number[] => Array.from({ length: 4 }, (_, d) => (d === i ? 1 : 0));

beforeEach(async () => {
  db = await openSherpaDb(`compact-${n++}`);
  invalidateSession();
  await vectorStore.append(db, ID, new Float32Array([0, 1, 2, 3].flatMap(axis)), 4);
  await chunkStore.putBatch(db, ["a", "b", "c", "d"].map((u, i) => chunk(i, u)));
});

describe("compactIndex", () => {
  it("does nothing when every row has a chunk", async () => {
    expect(await compactIndex(db, ID)).toBe(0);
  });

  it("drops dead rows and keeps each chunk with its own vector", async () => {
    await chunkStore.deleteByUrl(db, ID, "a");
    await chunkStore.deleteByUrl(db, ID, "c");

    expect(await compactIndex(db, ID)).toBe(2);

    const { data, count, dim } = await vectorStore.load(db, ID);
    const chunks = await chunkStore.listByIndex(db, ID);
    expect(count).toBe(2);
    expect(chunks.map((c) => [c.url, c.vectorId])).toEqual([["b", 0], ["d", 1]]);
    expect([...data.slice(0, dim)]).toEqual(axis(1));
    expect([...data.slice(dim)]).toEqual(axis(3));
  });

  it("drops the sparse index, whose postings name the old rows", async () => {
    await bm25Store.build(db, ID, [{ id: 3, title: "d", section: "", content: "d" }]);
    await chunkStore.deleteByUrl(db, ID, "a");
    await compactIndex(db, ID);
    expect(await bm25Store.load(db, ID)).toBeFalsy();
  });

  it("leaves appends starting at the next free row", async () => {
    await chunkStore.deleteByUrl(db, ID, "a");
    await compactIndex(db, ID);
    expect(await vectorStore.append(db, ID, new Float32Array(axis(0)), 4)).toBe(3);
  });

  it("empties the store when no chunk is left", async () => {
    for (const u of ["a", "b", "c", "d"]) await chunkStore.deleteByUrl(db, ID, u);
    expect(await compactIndex(db, ID)).toBe(4);
    expect(await vectorStore.count(db, ID)).toBe(0);
  });
});

it("dead rows cannot crowd live chunks out of the dense results", async () => {
  await chunkStore.deleteByUrl(db, ID, "a");
  const embed = async (): Promise<Float32Array> => new Float32Array([0.9, 0.1, 0, 0]);
  const session = await loadSession(db, ID);
  const { DEFAULT_RETRIEVE } = await import("@/retrieval/retrieve.js");
  const result = await retrieve({ db, indexId: ID, embedder: { dim: 4, embed }, session }, "zzz", {
    ...DEFAULT_RETRIEVE,
    topK: 1,
  });
  expect(result.articles.map((a) => a.url)).toEqual(["b"]);
});
