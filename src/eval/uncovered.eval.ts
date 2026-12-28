/**
 * How often does an answering model answer a question the docs do not cover
 * (`npm run eval:uncovered`)? The counterweight to eval:answers: a prompt that
 * declines less must not start inventing. Uses the Claude Code command line.
 */

import "fake-indexeddb/auto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "vitest";

import { createEmbedder } from "@/embed/embedder.js";
import { DEFAULT_EMBEDDING_MODEL_ID, findModel } from "@/embed/models.js";
import { isRefusal } from "@/generator/answerService.js";
import { SYSTEM } from "@/generator/byok.js";
import { BYOK_PACK, packContext } from "@/generator/context.js";
import { buildGroundedPrompt } from "@/generator/prompt.js";
import { DEFAULT_FLOORS } from "@/retrieval/confidence.js";
import { retrieve } from "@/retrieval/retrieve.js";
import { chunksFromExport, parseCorpusExport } from "@/storage/corpusExport.js";
import { parseBenchmark } from "./benchmark.js";
import { askClaude } from "./claudeCli.js";
import { ROOT, VectorCache, seedIndex } from "./loadCorpus.js";

const corpora = readdirSync(join(ROOT, "eval")).filter((f) => f.startsWith("sherpa-corpus-"));

it.skipIf(corpora.length === 0)("asks uncovered questions", async () => {
  const embedder = await createEmbedder(findModel(DEFAULT_EMBEDDING_MODEL_ID), {
    models: join(ROOT, "public/models/"), ort: join(ROOT, "public/ort/"),
  });
  const cache = new VectorCache(DEFAULT_EMBEDDING_MODEL_ID, embedder.dim);
  const questions = parseBenchmark(readFileSync(join(ROOT, "eval/benchmark.jsonl"), "utf8")).filter((q) => q.answerUrls.length === 0);

  const rows: { question: string; site: string; declinedBySherpa: boolean; prompt: string; answer?: string; declinedByModel?: boolean }[] = [];
  for (const file of corpora) {
    const corpus = parseCorpusExport(JSON.parse(readFileSync(join(ROOT, "eval", file), "utf8")));
    const { db, indexId, session } = await seedIndex(chunksFromExport(corpus, corpus.host), corpus.host, embedder, cache);
    for (const q of questions.filter((x) => x.site === corpus.host)) {
      const r = await retrieve({ db, indexId, embedder, session }, q.question);
      rows.push({
        question: q.question, site: q.site, declinedBySherpa: r.confidence < DEFAULT_FLOORS.refuse,
        prompt: buildGroundedPrompt(q.question, packContext(r.articles, BYOK_PACK)),
      });
    }
  }

  // Every question goes to the model, so its own judgement is measured too.
  let next = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (next < rows.length) {
      const row = rows[next++]!;
      const ask = () => askClaude("haiku", SYSTEM, row.prompt);
      row.answer = await ask().catch(ask);
      row.declinedByModel = isRefusal(row.answer);
    }
  }));
  writeFileSync(join(ROOT, "eval/wixqa/uncovered.json"), JSON.stringify(rows.map(({ prompt: _prompt, ...r }) => r), null, 1));
  const share = (f: (r: (typeof rows)[number]) => boolean): string => `${rows.filter(f).length} of ${rows.length}`;
  process.stdout.write(
    `not declined by Sherpa ${share((r) => !r.declinedBySherpa)}; not refused by the model ${share((r) => !r.declinedByModel)}; by neither ${share((r) => !r.declinedBySherpa && !r.declinedByModel)}\n`,
  );
}, 3_000_000);
