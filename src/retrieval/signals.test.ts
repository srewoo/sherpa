import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import type { StoredChunk } from "@/domain/records.js";
import { bm25Store } from "@/storage/bm25Store.js";
import { chunkStore } from "@/storage/chunks.js";
import { openSherpaDb, type SherpaDatabase } from "@/storage/db.js";
import { vectorStore } from "@/storage/vectors.js";
import { DEFAULT_FLOORS } from "./confidence.js";
import { DEFAULT_RETRIEVE, retrieve } from "./retrieve.js";
import { invalidateSession } from "./session.js";

const INDEX = "i";
let db: SherpaDatabase;
let n = 0;

interface Page {
  readonly slug: string;
  readonly body: string;
  readonly vector: readonly number[];
  readonly title?: readonly number[];
}

async function seed(pages: readonly Page[]): Promise<void> {
  await vectorStore.append(db, INDEX, new Float32Array(pages.flatMap((p) => p.vector)), 2);
  const chunks: StoredChunk[] = pages.map((p, vectorId) => ({
    indexId: INDEX, vectorId, text: p.body, body: p.body, url: `https://help.acme.com/${p.slug}`, anchor: undefined,
    headingPath: "", position: 0, title: p.slug, contentHash: p.slug,
    ...(p.title ? { titleVector: new Float32Array(p.title) } : {}),
  }));
  await chunkStore.putBatch(db, chunks);
  await bm25Store.build(db, INDEX, chunks.map((c) => ({ id: c.vectorId, title: c.title, section: "", content: c.body })));
}

const ask = async (question: string, seen: string[] = []) =>
  retrieve(
    { db, indexId: INDEX, embedder: { dim: 2, embed: async ([t]) => (seen.push(t!), new Float32Array([1, 0])) } },
    question,
    { ...DEFAULT_RETRIEVE, weights: { dense: 1, sparse: 0 } },
  );
const slugs = (r: Awaited<ReturnType<typeof ask>>): string[] => r.articles.map((a) => a.url.split("/").pop()!);

beforeEach(async () => {
  db = await openSherpaDb(`signals-${n++}`);
  invalidateSession();
});

describe("codes", () => {
  const pages: Page[] = [
    { slug: "near", body: "meetings and locked rooms", vector: [0.9, 0.436] },
    { slug: "exact", body: "MEETING_LOCKED means the host locked it", vector: [0.1, 0.995] },
  ];

  it("puts the page containing the code first and does not decline it", async () => {
    await seed(pages);
    const result = await ask("what does meeting_locked mean");
    expect(slugs(result)[0]).toBe("exact");
    expect(result.confidence).toBeGreaterThanOrEqual(DEFAULT_FLOORS.confident);
  });

  it("leaves the order alone for a code that is not in the index", async () => {
    await seed(pages);
    expect(slugs(await ask("what does OTHER_CODE mean"))[0]).toBe("near");
  });
});

describe("titles", () => {
  it("break a tie between equal passages without changing the similarity shown", async () => {
    await seed([
      { slug: "off", body: "a", vector: [0.8, 0.6], title: [0, 1] },
      { slug: "on", body: "b", vector: [0.8, 0.6], title: [1, 0] },
    ]);
    const result = await ask("anything");
    expect(slugs(result)[0]).toBe("on");
    expect(result.articles[0]!.similarity).toBeCloseTo(0.8, 5);
  });

  it("do not count against pages indexed without one", async () => {
    await seed([
      { slug: "untitled", body: "a", vector: [0.9, 0.436] },
      { slug: "titled", body: "b", vector: [0.8, 0.6], title: [0.8, 0.6] },
    ]);
    expect(slugs(await ask("anything"))[0]).toBe("untitled");
  });
});

it("a guess at the wording changes the order, never the confidence", async () => {
  await seed([
    { slug: "plain", body: "a", vector: [0.9, 0.436] },
    { slug: "guessed", body: "b", vector: [0.6, 0.8] },
  ]);
  const embed = async ([t]: readonly string[]) => new Float32Array(t === "guess" ? [0, 1] : [1, 0]);
  const run = (wording?: string) =>
    retrieve({ db, indexId: INDEX, embedder: { dim: 2, embed }, ...(wording ? { wording } : {}) }, "question", {
      ...DEFAULT_RETRIEVE, weights: { dense: 1, sparse: 0 },
    });
  const plain = await run();
  const helped = await run("guess");
  expect([slugs(plain)[0], slugs(helped)[0]]).toEqual(["plain", "guessed"]);
  expect(helped.confidence).toBe(plain.confidence);
});

it("a question naming the site is embedded with and without the name", async () => {
  await seed([{ slug: "a", body: "a", vector: [1, 0] }]);
  const seen: string[] = [];
  await ask("export reports from Acme", seen);
  expect(seen).toEqual(["export reports from Acme", "export reports from"]);
});
