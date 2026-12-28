/**
 * Answer the prompts from `npm run eval:answers` and grade the answers against
 * the support experts' (`node scripts/grade-answers.mjs [answering model]`).
 * Or grade answers that already exist, from `npm run eval:byok`:
 * `node scripts/grade-answers.mjs --answers byok-heldout.json`. Add
 * `--verdict-only` when comparing answers written from the same pages.
 *
 * Uses the Claude Code command line, so it needs no API key but does use your
 * Claude allowance: up to three requests per question. Grading by a model is not the
 * same as grading by a person; read some of `eval/wixqa/graded.json` yourself.
 */

import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "eval", "wixqa");
const ready = process.argv[2] === "--answers" ? process.argv[3] : undefined;
const source = ready ?? "prompts.json";
const target = ready ? `graded-${ready}` : "graded.json";
const ANSWERER = ready ? "the provider" : (process.argv[2] ?? "haiku");
const GRADER = "sonnet";
const verdictOnly = process.argv.includes("--verdict-only");
/** Ten processes at most: a full grading asks two things about each question at once. */
const PARALLEL = verdictOnly ? 10 : 5;

const RUBRIC = `You grade customer-support answers. You get a customer's question, a reference answer written by a support expert, the help pages the assistant was given, and the assistant's answer. The reference is right but not exhaustive: do not penalise extra detail that the pages support, or a different method that the pages support.
Reply with JSON only: {"verdict": "correct" | "partial" | "wrong" | "declined", "unsupported": true | false, "why": "<at most 15 words>"}
correct: a customer following it would solve the problem or get the right answer.
partial: right direction, but missing a step or fact that matters.
wrong: misleading, contradicts the reference, or answers a different question.
declined: says it does not have the answer.
unsupported: true if it states something about the product that the pages do not support.`;

const COVERAGE = `A customer asked a question. You get an expert's reference answer and three help pages. Decide whether the pages, on their own, contain what the customer needs to solve the problem or get the right answer. A different method that works counts.
Reply with JSON only: {"covered": true | false}`;

function ask(model, system, prompt) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "claude",
      ["-p", "--model", model, "--tools", "", "--system-prompt", system, "--output-format", "json", "--no-session-persistence"],
      { cwd: tmpdir(), stdio: ["pipe", "pipe", "ignore"], timeout: 240_000 },
    );
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.on("error", reject);
    child.on("close", () => {
      try {
        const reply = JSON.parse(out.slice(out.indexOf("{")));
        // A usage-limit notice arrives looking like an answer, apart from this flag.
        if (reply.is_error !== false) throw new Error(reply.result);
        resolve(reply.result);
      } catch {
        reject(new Error(`claude gave no usable reply: ${out.slice(-200)}`));
      }
    });
    child.stdin.end(prompt);
  });
}

const firstObject = (text) => JSON.parse(text.match(/\{[\s\S]*\}/)[0]);

async function grade(row) {
  const answer = row.answer ?? (await ask(ANSWERER, row.system, row.prompt));
  const verdict = ask(
    GRADER,
    RUBRIC,
    `QUESTION:\n${row.question}\n\nREFERENCE ANSWER:\n${row.reference}\n\nPAGES GIVEN TO THE ASSISTANT:\n${row.context}\n\nASSISTANT'S ANSWER:\n${answer}`,
  );
  const coverage = verdictOnly ? "{}" : ask(
    GRADER,
    COVERAGE,
    `QUESTION:\n${row.question}\n\nREFERENCE ANSWER:\n${row.reference}\n\nPAGES:\n${row.topThree}`,
  );
  const [reply, covered] = await Promise.all([verdict, coverage]);
  return { ...row, model: row.model ?? ANSWERER, answer, ...firstObject(reply), ...firstObject(covered) };
}

// Uncovered questions have no expert answer to grade against.
const rows = JSON.parse(await readFile(join(dir, source), "utf8")).filter((r) => r.reference && (!ready || r.answer));
// Pick up where an interrupted run stopped, but only for the very same prompts.
const earlier = JSON.parse(await readFile(join(dir, target), "utf8").catch(() => "[]"));
const graded = earlier.filter((g) => rows.some((r) => r.prompt === g.prompt && (ready ? r.answer === g.answer : g.model === ANSWERER)));
const todo = rows.filter((r) => !graded.some((g) => g.prompt === r.prompt));
const save = () => writeFile(join(dir, target), JSON.stringify(graded, null, 1));
let failed = 0;
let next = 0;
await Promise.all(
  Array.from({ length: PARALLEL }, async () => {
    while (next < todo.length) {
      const row = todo[next++];
      const result = await grade(row).catch(() => grade(row)).catch((e) => (failed++, console.error(String(e))));
      if (result) graded.push(result);
      // Saved as it goes, so a usage limit or a closed laptop loses little.
      if (graded.length % 10 === 0) await save();
    }
  }),
);
await save();

const share = (of, test) => `${((100 * of.filter(test).length) / Math.max(1, of.length)).toFixed(0)}%`.padStart(4);
const report = (label, of) =>
  console.log(
    `${label.padEnd(34)} n=${String(of.length).padStart(3)}  correct ${share(of, (r) => r.verdict === "correct")}  partial ${share(of, (r) => r.verdict === "partial")}  wrong ${share(of, (r) => r.verdict === "wrong")}  declined ${share(of, (r) => r.verdict === "declined")}  unsupported claim ${share(of, (r) => r.unsupported)}`,
  );
console.log(`answers by ${ANSWERER}, graded by ${GRADER}${failed ? `, ${failed} failed` : ""}`);
report("all questions", graded);
for (const s of new Set(graded.map((r) => r.source).filter(Boolean))) report(`  ${s}`, graded.filter((r) => r.source === s));
report("  the labelled page was provided", graded.filter((r) => r.rightPageGiven));
report("  it was not", graded.filter((r) => !r.rightPageGiven));
report("  Sherpa would have declined", graded.filter((r) => r.declinedBySherpa));
if (!verdictOnly) console.log(`top three pages contain the answer: ${share(graded, (r) => r.covered)}`);
