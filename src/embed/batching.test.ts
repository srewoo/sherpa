import { expect, it } from "vitest";
import { embedByLength } from "./batching.js";

it("groups texts by length and returns vectors in the order asked for", async () => {
  const texts = ["ccc", "a", "bbbbbbbb", "dd", "eeeee", "ffffff"];
  const batches: string[][] = [];
  const out = await embedByLength(texts, 2, async (batch) => {
    batches.push([...batch]);
    return new Float32Array(batch.flatMap((t) => [t.length, t.charCodeAt(0)]));
  });
  expect([...out]).toEqual(texts.flatMap((t) => [t.length, t.charCodeAt(0)]));
  expect(batches.map((b) => b.map((t) => t.length))).toEqual([[1, 2, 3, 5], [6, 8]]);
});

it("handles nothing to embed", async () => {
  expect((await embedByLength([], 2, async () => new Float32Array(0))).length).toBe(0);
});
