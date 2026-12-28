/**
 * Write out what an answering model would be given for each real support ticket
 * (`npm run eval:answers`). scripts/grade-answers.mjs then gets the answers and
 * grades them against the expert's.
 */

import "fake-indexeddb/auto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { z } from "zod";

import { createEmbedder } from "@/embed/embedder.js";
import { DEFAULT_EMBEDDING_MODEL_ID, findModel } from "@/embed/models.js";
import { SYSTEM } from "@/generator/byok.js";
import { BYOK_PACK, NANO_PACK, packContext } from "@/generator/context.js";
import { buildGroundedPrompt, formatContext } from "@/generator/prompt.js";
import { DEFAULT_FLOORS } from "@/retrieval/confidence.js";
import { retrieve } from "@/retrieval/retrieve.js";
import { chunksFromExport, parseCorpusExport } from "@/storage/corpusExport.js";
import { wordingKey } from "./benchmark.js";
import { ROOT, VectorCache, seedIndex } from "./loadCorpus.js";

const DIR = join(ROOT, "eval/wixqa");
const SPLIT = process.env["SHERPA_HELDOUT"] === "1" ? "heldout" : "tune";
const PACK = process.env["SHERPA_PACK"] === "nano" ? NANO_PACK : BYOK_PACK;

const questionSchema = z.object({
  split: z.string(), source: z.string(), question: z.string(), answer: z.string(), answerUrls: z.array(z.string()),
});

it.skipIf(!existsSync(join(DIR, "corpus.json")))("prepares answer prompts", async () => {
  const embedder = await createEmbedder(findModel(DEFAULT_EMBEDDING_MODEL_ID), {
    models: join(ROOT, "public/models/"), ort: join(ROOT, "public/ort/"),
  });
  const corpus = parseCorpusExport(JSON.parse(readFileSync(join(DIR, "corpus.json"), "utf8")));
  const cache = new VectorCache(DEFAULT_EMBEDDING_MODEL_ID, embedder.dim);
  const { db, indexId, session } = await seedIndex(chunksFromExport(corpus, corpus.host), corpus.host, embedder, cache);

  const wordingFile = join(ROOT, "eval/wordings.json");
  const wordings: Record<string, string> = existsSync(wordingFile) ? JSON.parse(readFileSync(wordingFile, "utf8")) : {};
  const questions = z.array(questionSchema).parse(JSON.parse(readFileSync(join(DIR, "questions.json"), "utf8")));
  const rows = [];
  for (const q of questions.filter((x) => x.split === SPLIT && x.source === "ticket")) {
    const wording = wordings[wordingKey({ site: corpus.host, question: q.question })];
    const result = await retrieve({ db, indexId, embedder, session, ...(wording ? { wording } : {}) }, q.question);
    const context = packContext(result.articles, PACK);
    rows.push({
      question: q.question,
      reference: q.answer,
      confidence: result.confidence,
      declinedBySherpa: result.confidence < DEFAULT_FLOORS.refuse,
      rightPageGiven: context.some((a) => q.answerUrls.includes(a.url)),
      system: SYSTEM,
      prompt: buildGroundedPrompt(q.question, context),
      context: formatContext(context),
      topThree: formatContext(context.slice(0, 3)),
    });
  }
  expect(rows.length).toBeGreaterThan(0);
  writeFileSync(join(DIR, "prompts.json"), JSON.stringify(rows, null, 1));
});
