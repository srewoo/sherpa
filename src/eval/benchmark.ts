/** Scoring for the labelled benchmark. Pure, so the arithmetic is unit-tested. */

import { z } from "zod";
import { DEFAULT_FLOORS } from "@/retrieval/confidence.js";

const benchmarkQuestionSchema = z
  .object({
    site: z.string().min(1),
    split: z.enum(["tune", "heldout", "codes"]),
    question: z.string().min(1),
    /** Empty marks a question this site's docs do not answer. */
    answerUrls: z.array(z.string().url()),
  })
  .strict();

/** The 400 real customer questions prepared by wixqa.eval.ts. */
export function parseWixQuestions(json: string): BenchmarkQuestion[] {
  return z
    .array(benchmarkQuestionSchema.extend({ source: z.string(), answer: z.string() }))
    .parse(JSON.parse(json))
    .map(({ source: _source, answer: _answer, ...question }) => question);
}

export type BenchmarkQuestion = z.infer<typeof benchmarkQuestionSchema>;

export const wordingKey = (q: Pick<BenchmarkQuestion, "site" | "question">): string => `${q.site}|${q.question}`;

export interface CaseOutcome {
  readonly question: BenchmarkQuestion;
  readonly urls: readonly string[];
  readonly confidence: number;
  readonly ms: number;
}

export interface Scores {
  readonly hit1: number;
  readonly hit3: number;
  readonly hit5: number;
  readonly mrr: number;
  readonly p95: number;
  /** Share of unanswerable questions not refused. */
  readonly falseAnswers: number;
  /** Share of those answered without a caveat, the harmful kind. */
  readonly confidentlyWrong: number;
  /** Share of answerable questions refused. */
  readonly wronglyRefused: number;
}

/** Strict, unlike the hand-edited set: a dropped line here would change the score. */
export function parseBenchmark(jsonl: string): BenchmarkQuestion[] {
  return jsonl
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("//"))
    .map((line) => benchmarkQuestionSchema.parse(JSON.parse(line)));
}

export function reciprocalRank(outcome: CaseOutcome): number {
  const rank = outcome.urls.findIndex((u) => outcome.question.answerUrls.includes(u));
  return rank < 0 ? 0 : 1 / (rank + 1);
}

const isAnswerable = (o: CaseOutcome): boolean => o.question.answerUrls.length > 0;

export function scoreCases(outcomes: readonly CaseOutcome[]): Scores {
  const ranks = outcomes.filter(isAnswerable).map(reciprocalRank);
  const n = Math.max(1, ranks.length);
  const within = (k: number): number => ranks.filter((r) => r >= 1 / k - 1e-9).length / n;
  const share = (of: readonly CaseOutcome[], test: (c: number) => boolean): number =>
    of.filter((o) => test(o.confidence)).length / Math.max(1, of.length);
  const unanswerable = outcomes.filter((o) => !isAnswerable(o));
  const times = outcomes.map((o) => o.ms).sort((a, b) => a - b);
  return {
    hit1: within(1),
    hit3: within(3),
    hit5: within(5),
    mrr: ranks.reduce((a, b) => a + b, 0) / n,
    p95: times[Math.min(times.length - 1, Math.floor(times.length * 0.95))] ?? 0,
    falseAnswers: share(unanswerable, (c) => c >= DEFAULT_FLOORS.refuse),
    confidentlyWrong: share(unanswerable, (c) => c >= DEFAULT_FLOORS.confident),
    wronglyRefused: share(outcomes.filter(isAnswerable), (c) => c < DEFAULT_FLOORS.refuse),
  };
}

/**
 * Mean change in reciprocal rank with a bootstrap 95% interval.
 *
 * An interval that includes zero means the sample cannot tell the variants
 * apart, which is the usual outcome and the reason this exists.
 */
export function pairedDelta(
  before: readonly CaseOutcome[],
  after: readonly CaseOutcome[],
  rounds = 2000,
): { mean: number; low: number; high: number } {
  const then = new Map(before.map((o) => [`${o.question.site}|${o.question.question}`, reciprocalRank(o)]));
  const diffs = after
    .filter(isAnswerable)
    .map((o) => reciprocalRank(o) - (then.get(`${o.question.site}|${o.question.question}`) ?? 0));
  if (diffs.length === 0) return { mean: 0, low: 0, high: 0 };

  let seed = 1;
  const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
  const means = Array.from({ length: rounds }, () =>
    mean(diffs.map(() => diffs[Math.floor(random() * diffs.length)]!)),
  ).sort((a, b) => a - b);
  return { mean: mean(diffs), low: means[Math.floor(rounds * 0.025)]!, high: means[Math.floor(rounds * 0.975)]! };
}
