/**
 * Labelled benchmark across every site in `eval/benchmark.jsonl` (`npm run eval:bench`).
 *
 * Runs each retrieval variant over the same questions, so a feature has to win a
 * paired comparison to earn its place. Tune on `tune`; `heldout` is there to report.
 *
 *   SHERPA_VARIANTS=shipped,dense-only npm run eval:bench
 *   SHERPA_HELDOUT=1 npm run eval:bench         # final numbers, once tuning is over
 *   SHERPA_MISSES=1 npm run eval:bench          # list what each variant gets wrong
 */

import "fake-indexeddb/auto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { createEmbedder } from "@/embed/embedder.js";
import { DEFAULT_EMBEDDING_MODEL_ID, findModel } from "@/embed/models.js";
import { retrieve } from "@/retrieval/retrieve.js";
import { chunksFromExport, parseCorpusExport } from "@/storage/corpusExport.js";

import { parseBenchmark, parseWixQuestions, wordingKey, scoreCases, pairedDelta, type CaseOutcome } from "./benchmark.js";
import { ROOT, VectorCache, seedIndex, type EvalIndex } from "./loadCorpus.js";
import { VARIANTS, type Variant } from "./variants.js";

const MODEL_ID = process.env["SHERPA_MODEL_ID"] ?? DEFAULT_EMBEDDING_MODEL_ID;
const WANTED = process.env["SHERPA_VARIANTS"]?.split(",");
/** Held-out numbers stay hidden while tuning; asking for them is a deliberate act. */
const SPLITS = process.env["SHERPA_HELDOUT"] === "1" ? (["tune", "codes", "heldout"] as const) : (["tune", "codes"] as const);
const SHOW_MISSES = process.env["SHERPA_MISSES"] === "1";
const assets = { models: join(ROOT, "public/models/"), ort: join(ROOT, "public/ort/") };

const pct = (x: number): string => `${(x * 100).toFixed(1)}%`.padStart(7);

/** The crawled sites are not in the repository; without them there is nothing to run on. */
const WIXQA = existsSync(join(ROOT, "eval/wixqa/questions.json"));
const corpora = [
  ...readdirSync(join(ROOT, "eval")).filter((f) => f.startsWith("sherpa-corpus-")),
  ...(WIXQA ? ["wixqa/corpus.json"] : []),
];

describe.skipIf(corpora.length === 0)("labelled benchmark", () => {
  it(
    "compares retrieval variants on real corpora",
    async () => {
      const all = [
        ...parseBenchmark(readFileSync(join(ROOT, "eval/benchmark.jsonl"), "utf8")),
        ...(WIXQA ? parseWixQuestions(readFileSync(join(ROOT, "eval/wixqa/questions.json"), "utf8")) : []),
      ];
      const embedder = await createEmbedder(findModel(MODEL_ID), assets);
      const cache = new VectorCache(MODEL_ID, embedder.dim);

      const sites = new Map<string, EvalIndex>();
      for (const file of corpora) {
        const corpus = parseCorpusExport(JSON.parse(readFileSync(join(ROOT, "eval", file), "utf8")));
        const known = new Set(corpus.chunks.map((c) => c.url));
        const orphan = all.find((q) => q.site === corpus.host && q.answerUrls.length > 0 && !q.answerUrls.some((u) => known.has(u)));
        expect(orphan, "a question whose labels are all outside its corpus").toBeUndefined();
        sites.set(corpus.host, await seedIndex(chunksFromExport(corpus, corpus.host), corpus.host, embedder, cache));
      }

      const questions = all.filter((q) => sites.has(q.site));
      const wordingFile = join(ROOT, "eval/wordings.json");
      const wordings: Record<string, string> = existsSync(wordingFile) ? JSON.parse(readFileSync(wordingFile, "utf8")) : {};
      const variants: Variant[] = VARIANTS.filter((v) => !WANTED || WANTED.includes(v.name));
      const lines = [`SHERPA BENCHMARK   ${MODEL_ID}   ${questions.length} questions`,
        "refused: answerable questions declined.  false: unanswerable questions not declined.",
        "The retrieval tiers alone; an answering model can still decline on top of this.",
        "",
      ];
      let baseline: CaseOutcome[] | undefined;

      for (const variant of variants) {
        const outcomes: CaseOutcome[] = [];
        for (const q of questions) {
          const { db, indexId, session } = sites.get(q.site)!;
          const started = performance.now();
          const result = await retrieve(
            { db, indexId, embedder, session, ...(variant.worded && wordings[wordingKey(q)] ? { wording: wordings[wordingKey(q)]! } : {}) },
            q.question,
            variant.options,
          );
          outcomes.push({
            question: q,
            urls: result.articles.map((a) => a.url),
            confidence: result.confidence,
            ms: performance.now() - started,
          });
        }

        lines.push(`${variant.name}`);
        for (const split of SPLITS) {
          for (const site of ["all", ...sites.keys()]) {
            if (site !== "all" && !questions.some((q) => q.site === site && q.split === split)) continue;
            const s = scoreCases(outcomes.filter((o) => o.question.split === split && (site === "all" || o.question.site === site)));
            lines.push(
              `  ${split.padEnd(8)}${site.padEnd(22)} hit@1${pct(s.hit1)}  hit@3${pct(s.hit3)}  hit@5${pct(s.hit5)}  MRR ${s.mrr.toFixed(3)}  refused${pct(s.wronglyRefused)}  false${pct(s.falseAnswers)} (unhedged${pct(s.confidentlyWrong)})  p95 ${s.p95.toFixed(0)}ms`,
            );
          }
          if (baseline) {
            const pick = (all: CaseOutcome[]): CaseOutcome[] => all.filter((o) => o.question.split === split);
            const d = pairedDelta(pick(baseline), pick(outcomes));
            lines.push(`  ${split.padEnd(8)}MRR vs ${variants[0]!.name}: ${d.mean.toFixed(3)}  95% CI [${d.low.toFixed(3)}, ${d.high.toFixed(3)}]`);
          }
        }
        baseline ??= outcomes;
        if (SHOW_MISSES) {
          for (const o of outcomes.filter((x) => x.question.split === "tune" && x.question.answerUrls.length > 0)) {
            const rank = o.urls.findIndex((u) => o.question.answerUrls.includes(u));
            if (rank >= 0 && rank < 3) continue;
            lines.push(`    miss(${rank + 1}) ${o.question.question}`);
            lines.push(`      want ${o.question.answerUrls[0]}`, ...o.urls.slice(0, 3).map((u) => `      got  ${u}`));
          }
        }
        lines.push("");
      }

      const report = lines.join("\n");
      process.stdout.write(`\n${report}\n`);
      if (!WANTED && SPLITS.length === 3) writeFileSync(join(ROOT, "eval/benchmark-report.txt"), report, "utf8");
    },
    60 * 60_000,
  );
});
