/**
 * Ask a model for the documentation's wording of every benchmark question
 * (`npm run eval:wordings`), and keep the replies so later runs are repeatable
 * and free. Uses the Claude Code command line: one short request per question.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "vitest";
import { z } from "zod";

import { SYSTEM } from "@/generator/byok.js";
import { documentationWording } from "@/retrieval/wording.js";
import { parseBenchmark, parseWixQuestions, wordingKey } from "./benchmark.js";
import { askClaude } from "./claudeCli.js";
import { ROOT } from "./loadCorpus.js";

const FILE = join(ROOT, "eval/wordings.json");
const WIX = join(ROOT, "eval/wixqa/questions.json");
const PARALLEL = 8;

it("collects wordings", async () => {
  const known: Record<string, string> = existsSync(FILE)
    ? z.record(z.string(), z.string()).parse(JSON.parse(readFileSync(FILE, "utf8")))
    : {};
  const questions = [
    ...parseBenchmark(readFileSync(join(ROOT, "eval/benchmark.jsonl"), "utf8")),
    ...(existsSync(WIX) ? parseWixQuestions(readFileSync(WIX, "utf8")) : []),
  ].filter((q) => !(wordingKey(q) in known));

  let next = 0;
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      while (next < questions.length) {
        const q = questions[next++]!;
        const wording = await documentationWording(q.question, q.site, (p) => askClaude("haiku", SYSTEM, p), 100_000);
        if (wording) known[wordingKey(q)] = wording;
        if (next % 40 === 0) writeFileSync(FILE, JSON.stringify(known, null, 1));
      }
    }),
  );
  writeFileSync(FILE, JSON.stringify(known, null, 1));
  process.stdout.write(`${Object.keys(known).length} wordings, ${questions.length} asked for\n`);
}, 3_000_000);
