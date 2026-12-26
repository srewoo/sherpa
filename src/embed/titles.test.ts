import { expect, it } from "vitest";
import type { StoredChunk } from "@/domain/records.js";
import { withTitleVectors } from "./titles.js";

const chunk = (title: string, position: number): StoredChunk => ({
  indexId: "i", vectorId: 0, text: "", body: "", url: title, anchor: undefined, headingPath: "", position, title, contentHash: "",
});

it("embeds each distinct title once and puts it on the page's first chunk", async () => {
  const calls: string[][] = [];
  const embedder = {
    dim: 2,
    embed: async (texts: readonly string[]) => {
      calls.push([...texts]);
      return new Float32Array(texts.flatMap((t) => [t.length, 1]));
    },
  };
  const out = await withTitleVectors([chunk("ab", 0), chunk("ab", 1), chunk("abc", 0), chunk("ab", 0), chunk("", 0)], embedder);
  expect(calls).toEqual([["ab", "abc"]]);
  expect(out.map((c) => c.titleVector && [...c.titleVector])).toEqual([[2, 1], undefined, [3, 1], [2, 1], undefined]);
});
