/**
 * Real answers from a user's own provider, through the code the extension runs
 * (`npm run eval:byok`): the wording guess with its real deadline, then
 * retrieval, then the answer. Needs SHERPA_PROVIDER, SHERPA_API_KEY and
 * SHERPA_ANSWER_MODEL. Spends real money, up to SHERPA_CAP_USD in total.
 *
 * SHERPA_SET is `pilot` (default, 10 questions), `tune` for choosing between
 * versions, or `heldout` for confirming one; the last two add the questions no
 * help centre covers. SHERPA_LABEL names the output, so versions can be compared.
 * Grade the result with scripts/grade-answers.mjs.
 */

import "fake-indexeddb/auto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "vitest";
import { z } from "zod";

import type { RetrievedArticle } from "@/domain/retrieval.js";
import { createEmbedder, type Embedder } from "@/embed/embedder.js";
import { DEFAULT_EMBEDDING_MODEL_ID, findModel } from "@/embed/models.js";
import { isRefusal } from "@/generator/answerService.js";
import { ByokGenerator } from "@/generator/byok.js";
import { BYOK_PACK, packContext } from "@/generator/context.js";
import { buildGroundedPrompt, formatContext } from "@/generator/prompt.js";
import { rateFor, type ModelRate } from "@/generator/usage.js";
import { RateLimiter } from "@/lib/rateLimit.js";
import { DEFAULT_FLOORS } from "@/retrieval/confidence.js";
import { retrieve } from "@/retrieval/retrieve.js";
import { documentationWording } from "@/retrieval/wording.js";
import { chunksFromExport, parseCorpusExport, type CorpusExport } from "@/storage/corpusExport.js";
import { parseBenchmark } from "./benchmark.js";
import { ROOT, VectorCache, seedIndex } from "./loadCorpus.js";
import { MAX_OUTPUT_TOKENS, SpendCap } from "./spendCap.js";

const DIR = join(ROOT, "eval/wixqa");
const KEY = process.env["SHERPA_API_KEY"];
const SET = z.enum(["pilot", "tune", "heldout"]).parse(process.env["SHERPA_SET"] ?? "pilot");
const FULL = SET !== "pilot";
const OUTPUT = `byok-${[SET, process.env["SHERPA_LABEL"]].filter(Boolean).join("-")}.json`;
/** Wording guesses are kept, so two versions of the prompt answer from the same pages. */
const WORDINGS = join(DIR, "byok-wordings.json");
const PILOT_SIZE = 10;
const PARALLEL = 16;
/** Not in RATES, which holds Anthropic's only. From developers.openai.com on the date shown. */
const EXTRA_RATES: Record<string, ModelRate> = {
  "gpt-5.4-mini": { inputPerMillion: 0.75, outputPerMillion: 4.5, verifiedOn: "2026-12-28" },
};

const wixSchema = z.object({
  site: z.string(), split: z.string(), source: z.string(), question: z.string(), answer: z.string(), answerUrls: z.array(z.string()),
});

interface Row {
  readonly site: string;
  readonly source: string;
  readonly question: string;
  readonly reference: string;
  readonly answerUrls: readonly string[];
  wording?: string;
  wordingMs?: number;
  confidence?: number;
  rank?: number;
  context?: readonly RetrievedArticle[];
  answer?: string;
  firstTokenMs?: number;
  answerMs?: number;
  error?: string;
}

async function inParallel(rows: readonly Row[], work: (row: Row) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (next < rows.length) await work(rows[next++]!);
  }));
}

/** The product's own client, metered. A fresh one per call, as in the extension. */
function meteredClient(cap: SpendCap, model: string): ByokGenerator {
  let settle: ((usd?: number) => void) | undefined;
  return new ByokGenerator(
    { provider: z.enum(["openai", "anthropic", "gemini"]).parse(process.env["SHERPA_PROVIDER"]), model, apiKey: KEY! },
    {
      limiter: new RateLimiter({ max: 100, windowMs: 1_000 }),
      onUsage: (usage) => settle?.(cap.cost(usage)),
      fetchImpl: async (input) => {
        const sent = input as Request;
        const body = await sent.text();
        const limited = sent.url.includes("openai.com")
          ? JSON.stringify({ ...(JSON.parse(body) as object), max_completion_tokens: MAX_OUTPUT_TOKENS })
          : body;
        settle?.(); // an earlier attempt that never reported: assume the worst
        settle = cap.reserve(body.length);
        const res = await fetch(sent.url, { method: "POST", headers: sent.headers, body: limited, signal: sent.signal });
        if (!res.ok) settle(0);
        return res;
      },
    },
  );
}

async function search(rows: readonly Row[], corpus: CorpusExport, embedder: Embedder, cache: VectorCache): Promise<void> {
  const { db, indexId, session } = await seedIndex(chunksFromExport(corpus, corpus.host), corpus.host, embedder, cache);
  for (const row of rows.filter((r) => r.site === corpus.host)) {
    const result = await retrieve({ db, indexId, embedder, session, ...(row.wording ? { wording: row.wording } : {}) }, row.question);
    row.confidence = result.confidence;
    row.rank = result.articles.findIndex((a) => row.answerUrls.includes(a.url)) + 1;
    row.context = packContext(result.articles, BYOK_PACK);
  }
}

function loadRows(): Row[] {
  const tickets = z.array(wixSchema).parse(JSON.parse(readFileSync(join(DIR, "questions.json"), "utf8")));
  const real = tickets
    .filter((q) => q.split === (SET === "heldout" ? "heldout" : "tune") && (FULL || q.source === "ticket"))
    .map((q) => ({ site: q.site, source: q.source, question: q.question, reference: q.answer, answerUrls: q.answerUrls }));
  if (!FULL) return real.slice(0, PILOT_SIZE);
  const uncovered = parseBenchmark(readFileSync(join(ROOT, "eval/benchmark.jsonl"), "utf8"))
    .filter((q) => q.answerUrls.length === 0)
    .map((q) => ({ site: q.site, source: "uncovered", question: q.question, reference: "", answerUrls: [] }));
  return [...real, ...uncovered];
}

function report(rows: readonly Row[], cap: SpendCap, before: number): void {
  const print = (line: string): void => void process.stdout.write(`${line}\n`);
  const at = (xs: number[], p: number): string => ((xs.sort((a, b) => a - b)[Math.floor(xs.length * p)] ?? 0) / 1000).toFixed(1);
  const times = (pick: (r: Row) => number | undefined): string => {
    const xs = rows.map(pick).filter((x): x is number => x !== undefined);
    return `median ${at(xs, 0.5)}s, p95 ${at(xs, 0.95)}s`;
  };
  print(`${rows.length} questions, ${rows.filter((r) => r.error).length} failed, $${(cap.spent - before).toFixed(3)} this run, $${cap.spent.toFixed(3)} in total`);
  print(`wording: ${times((r) => r.wordingMs)}; missed ${rows.filter((r) => !r.wording).length}`);
  print(`first words: ${times((r) => r.firstTokenMs)}; whole answer: ${times((r) => r.answerMs)}`);
  for (const source of new Set(rows.map((r) => r.source))) {
    const of = rows.filter((r) => r.source === source);
    const top = (k: number): number => of.filter((r) => r.rank && r.rank <= k).length;
    print(source === "uncovered"
      ? `uncovered: ${of.length}; past Sherpa's own check ${of.filter((r) => (r.confidence ?? 0) >= DEFAULT_FLOORS.refuse).length}; model replied without the refusal sentence ${of.filter((r) => r.answer && !isRefusal(r.answer)).length}`
      : `${source}: ${of.length}; right page top 1/3/5: ${top(1)}/${top(3)}/${top(5)}`);
  }
  for (const e of new Set(rows.flatMap((r) => (r.error ? [r.error] : [])))) print(`  error: ${e}`);
}

it.skipIf(!KEY || !existsSync(join(DIR, "corpus.json")))("answers through the real provider", async () => {
  const model = z.string().min(1).parse(process.env["SHERPA_ANSWER_MODEL"]);
  const rate = rateFor(model) ?? EXTRA_RATES[model];
  if (!rate) throw new Error(`no published price on file for ${model}, so its spending can't be capped`);
  const cap = new SpendCap(join(DIR, "spend.json"), z.coerce.number().positive().parse(process.env["SHERPA_CAP_USD"]), rate);
  const before = cap.spent;
  const rows = loadRows();

  // Before any embedding work, which would hold up the replies and distort the deadline.
  const known = existsSync(WORDINGS) ? z.record(z.string(), z.string()).parse(JSON.parse(readFileSync(WORDINGS, "utf8"))) : {};
  await inParallel(rows, async (row) => {
    const key = `${model}|${row.site}|${row.question}`;
    if (known[key]) return void (row.wording = known[key]);
    const started = performance.now();
    const client = meteredClient(cap, model);
    const wording = await documentationWording(row.question, row.site, (p) => client.complete(p));
    if (wording) known[key] = row.wording = wording;
    row.wordingMs = performance.now() - started;
  });

  writeFileSync(WORDINGS, JSON.stringify(known, null, 1));

  const embedder = await createEmbedder(findModel(DEFAULT_EMBEDDING_MODEL_ID), {
    models: join(ROOT, "public/models/"), ort: join(ROOT, "public/ort/"),
  });
  const cache = new VectorCache(DEFAULT_EMBEDDING_MODEL_ID, embedder.dim);
  const files = [join(DIR, "corpus.json"), ...readdirSync(join(ROOT, "eval")).filter((f) => f.startsWith("sherpa-corpus-")).map((f) => join(ROOT, "eval", f))];
  const sites = new Set(rows.map((r) => r.site));
  for (const file of files) {
    const corpus = parseCorpusExport(JSON.parse(readFileSync(file, "utf8")));
    if (sites.has(corpus.host)) await search(rows, corpus, embedder, cache);
  }

  await inParallel(rows, async (row) => {
    const started = performance.now();
    try {
      let answer = "";
      for await (const { delta } of meteredClient(cap, model).answer({ query: row.question, context: row.context ?? [] })) {
        row.firstTokenMs ??= performance.now() - started;
        answer += delta;
      }
      row.answer = answer;
      row.answerMs = performance.now() - started;
    } catch (error) {
      row.error = String(error);
    }
  });

  writeFileSync(join(DIR, OUTPUT), JSON.stringify(rows.map(({ context = [], ...row }) => ({
    ...row,
    model,
    declinedBySherpa: (row.confidence ?? 0) < DEFAULT_FLOORS.refuse,
    declinedByModel: row.answer !== undefined && isRefusal(row.answer),
    rightPageGiven: context.some((a) => row.answerUrls.includes(a.url)),
    prompt: buildGroundedPrompt(row.question, context),
    context: formatContext(context),
    topThree: formatContext(context.slice(0, 3)),
  })), null, 1));
  report(rows, cap, before);
});
