import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pairedDelta, parseBenchmark, scoreCases, type CaseOutcome } from "./benchmark.js";
import { checkSelfRetrieval } from "./loadCorpus.js";
import { chunksFromExport, type CorpusExport } from "@/storage/corpusExport.js";
import type { IndexSession } from "@/retrieval/session.js";

const outcome = (question: string, answer: string | null, urls: string[], confidence = 0.8): CaseOutcome => ({
  question: { site: "s", split: "tune", question, answerUrls: answer ? [answer] : [] },
  urls,
  confidence,
  ms: 1,
});

describe("scoreCases", () => {
  it("scores ranks over answerable questions only", () => {
    const s = scoreCases([
      outcome("q1", "a", ["a", "b"]),
      outcome("q2", "a", ["b", "c", "a"]),
      outcome("q3", "a", ["b"]),
      outcome("q4", null, ["b"]),
    ]);
    expect(s.hit1).toBeCloseTo(1 / 3);
    expect(s.hit3).toBeCloseTo(2 / 3);
    expect(s.mrr).toBeCloseTo((1 + 1 / 3) / 3);
  });
});

it("scoreCases separates hedged, unhedged and refused outcomes", () => {
  const s = scoreCases([
    outcome("a1", "a", ["a"], 0.9),
    outcome("a2", "a", ["a"], 0.1),
    outcome("u1", null, ["b"], 0.9),
    outcome("u2", null, ["b"], 0.5),
    outcome("u3", null, ["b"], 0.1),
    outcome("u4", null, ["b"], 0.1),
  ]);
  expect(s).toMatchObject({ wronglyRefused: 0.5, falseAnswers: 0.5, confidentlyWrong: 0.25 });
});

describe("pairedDelta", () => {
  it("is exactly zero for identical runs and positive for a consistent win", () => {
    const worse = Array.from({ length: 20 }, (_, i) => outcome(`q${i}`, "a", ["b", "a"]));
    const better = worse.map((o) => ({ ...o, urls: ["a", "b"] }));
    expect(pairedDelta(worse, worse)).toEqual({ mean: 0, low: 0, high: 0 });
    expect(pairedDelta(worse, better).low).toBeGreaterThan(0);
  });
});

describe("the shipped benchmark", () => {
  const questions = parseBenchmark(readFileSync("eval/benchmark.jsonl", "utf8")).filter((q) => q.split !== "codes");

  it("is large enough to conclude from, with enough unanswerable questions", () => {
    const unanswerable = questions.filter((q) => q.answerUrls.length === 0).length;
    expect(questions.length).toBeGreaterThanOrEqual(150);
    expect(unanswerable / questions.length).toBeGreaterThanOrEqual(0.3);
  });

  it("never asks the same question twice on one site", () => {
    expect(new Set(questions.map((q) => `${q.site}|${q.question}`)).size).toBe(questions.length);
  });
});

describe("eval corpus alignment", () => {
  const corpus = {
    chunks: ["x", "y", "z"].map((text, i) => ({
      vectorId: 900 + i, text, body: text, url: text, headingPath: "", title: text, position: 0, contentHash: text,
    })),
  } as unknown as CorpusExport;
  // Keyed by the first letter: the embedded text is the title, then the body.
  const vectorOf: Record<string, number[]> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
  const embed = async (texts: readonly string[]): Promise<Float32Array> =>
    new Float32Array(texts.flatMap((t) => vectorOf[t[0]!]!));
  const session = (order: string[]): IndexSession =>
    ({ vectors: { data: new Float32Array(order.flatMap((t) => vectorOf[t]!)), dim: 3, count: 3 } }) as unknown as IndexSession;

  it("numbers chunks by row, ignoring exported ids", () => {
    expect(chunksFromExport(corpus, "i").map((c) => c.vectorId)).toEqual([0, 1, 2]);
  });

  it("accepts matched pairs and rejects scrambled ones", async () => {
    const chunks = chunksFromExport(corpus, "i");
    await expect(checkSelfRetrieval({ chunks, session: session(["x", "y", "z"]) }, { embed })).resolves.toBeUndefined();
    await expect(checkSelfRetrieval({ chunks, session: session(["y", "z", "x"]) }, { embed })).rejects.toThrow("misaligned");
  });
});
