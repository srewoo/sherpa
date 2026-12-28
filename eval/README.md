# Sherpa eval

`npm test` checks logic with a stand-in embedder. The runs here use the real
model on real help centres, which is the only way to learn whether a change
helps.

The help centres themselves are not in the repository, because they are other
companies' work. `npm run eval:wixqa` downloads the one published for this
purpose (WixQA, MIT licence); the other three need crawling again.

## The benchmark

```bash
npm run eval:wixqa                       # once: fetch and prepare WixQA
npm run eval:bench                       # while changing things
SHERPA_MISSES=1 npm run eval:bench       # and list what it gets wrong
SHERPA_HELDOUT=1 npm run eval:bench      # final numbers, saved to benchmark-report.txt
```

**WixQA** has 400 real customer questions, split evenly into `tune` and `heldout`.
Trust these first. They have overturned two conclusions drawn from the invented
questions: that a larger embedding model helps, and that the product's name
should be dropped from questions.

**`benchmark.jsonl`** has invented ones, in three splits:

- `tune`: 121 answerable and 54 unanswerable questions. Every ranking weight and
  refusal threshold was chosen on these.
- `heldout`: 62 and 36, written before any result on them was seen. Report these,
  and do not tune on them. Once they have influenced a decision, write new ones.
- `codes`: 60 identifiers that occur on exactly one page.

Articles were picked at random and Claude wrote the questions, avoiding the
pages' own wording. They are harder than most real questions and are not a
substitute for them: replace them with search logs or tickets when you can. Only
`tune` had its near-miss articles reviewed for other valid answers, so `heldout`
ranking scores run a little low.

**Before adding a ranking feature,** add it to `src/eval/variants.ts`. Keep it if
its MRR interval against `shipped` stays above zero without more false answers.

To add a site, crawl it, export it from **Options → Indexes**, and save the file
here as `sherpa-corpus-<host>.json`.

## Written answers

```bash
npm run eval:wordings                    # ask a model to word each search
npm run eval:answers                     # prepare 100 tickets; SHERPA_HELDOUT=1 for the other half
node scripts/grade-answers.mjs           # answer and grade them; resumes if interrupted
npm run eval:uncovered                   # does it answer what the docs don't cover?
```

These use the Claude Code command line and count against your Claude allowance:
several hundred requests in all. Always run the last one after making the prompt
decline less.

## Judging whole answers on your own site

1. **Export a corpus.** Options → Indexes → **Export** on the site you want to
   measure. Save it as `eval/corpus.json`. Text only, no vectors — the harness
   recomputes those with whichever model it is testing.

2. **Label questions** in `eval/questions.jsonl` (format documented in the file).
   Draw them from support tickets and help-centre search logs. Invented questions
   use the docs' own words and hide the vocabulary mismatch that actually breaks
   retrieval.

3. **Run it.**

   ```bash
   npm run eval                          # retrieval only — seconds after the first run
   SHERPA_API_KEY=sk-... npm run eval    # also measures the generated answer
   ```

   Vectors are cached under `.eval-cache/` by embedded text, so only new or
   changed chunks are re-embedded on later runs.

## Reading the report

Three numbers, deliberately not combined — "the answer was bad" has three
different causes and they need different fixes:

| Number | Means | Points at |
|---|---|---|
| `hit@k`, `MRR` | Did retrieval find the right article? | chunking, fusion |
| `context coverage` | Did the assembled context contain the required facts? | article assembly, neighbour span, context budget |
| `answer coverage` | Did the answer keep them? | the model tier, the grounding prompt |

High recall + high context coverage + low answer coverage is a **generation**
problem. High recall + low context coverage is an **assembly** problem. A single
score hides both.

Two more, which trade against each other and must be read together:

- `false answers` — answered a question the docs don't cover.
- `missed answers` — refused a question whose article it had already retrieved.

Lowering the refusal floor improves the second and worsens the first. Tuning
either one alone is how a floor ends up wrong.

## Environment

| Variable | Default | Purpose |
|---|---|---|
| `SHERPA_CORPUS` | `eval/corpus.json` | exported index |
| `SHERPA_QUESTIONS` | `eval/questions.jsonl` | labelled set |
| `SHERPA_MODEL_ID` | bundled default | embedding model to test |
| `SHERPA_FLOOR` | shipped default | refusal threshold to test |
| `SHERPA_API_KEY` | — | set to measure generation too |
| `SHERPA_PROVIDER` | `anthropic` | `openai` / `anthropic` / `gemini` |
| `SHERPA_ANSWER_MODEL` | `claude-sonnet-5` | answering model |

Nothing here asserts a threshold. This run informs a decision; a gate would get
tuned until it passed.
