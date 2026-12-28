# Sherpa — Local-First Help-Site Answer Engine

A Chrome MV3 extension that crawls a documentation site, indexes it **entirely in the browser**, and answers questions from that index — no servers, no accounts, no per-query cost. Section numbers such as "PRD 5.8" in the code refer to a product spec that is not in this repository.

## Quick start

```bash
npm install
npm test          # unit tests, pipeline checks and perf budgets
npm run build     # → dist/, plus artifacts/sherpa-<version>.zip for the store
```

Then load it in Chrome: `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select `dist/`. On first install Sherpa opens its privacy disclosure; after that the toolbar icon (or `⌘⇧K` / `Ctrl+Shift+K`) opens the side panel, and the **Options** page hosts crawl setup, indexes, unanswered questions and settings.

`npm run build` downloads the embedding model (~100 MB, in one version for graphics cards and one for the CPU) into `public/models/` the first time, from a pinned revision with checksums. The built extension contains it and downloads nothing. The build also copies the ONNX runtime out of `node_modules` into `public/ort/`.

## Architecture (PRD §6)

| Context | Responsibility |
|---|---|
| **Side panel** (`src/sidepanel`) | React chat UI — grounded answers, citations, source cards, tier indicator, site switcher |
| **Service worker** (`src/background`) | Thin lifecycle/routing; opens the panel; creates the offscreen doc; resumes crawls on browser startup |
| **Offscreen document** (`src/offscreen`) | The crawl loop + embedding + retrieval + generation (dodges the 30s worker timeout) |
| **Options page** (`src/options`) | First-run disclosure, crawl setup, index management, unanswered questions, settings |
| **IndexedDB** (`src/storage`) | Frontier, pages, chunks, sharded vectors, BM25 blob, query log, registry — versioned schema with migrations |

### The pipeline
`crawl` (`src/crawl`) → `extract` (`src/extract`, Readability + a structure-preserving walker) → `chunk` (`src/lib/chunk`) → `embed` (`src/embed`, transformers.js `bge-small-en-v1.5`, 384-d, on the graphics card when there is one) → `store` (`src/storage`) → `retrieve` (`src/retrieval`) → `answer` (`src/generator`, 3 tiers).

### Retrieval

- **Dense search over passages and titles.** Every passage is embedded with its page title in front, and each title is embedded on its own as well. The two are blended 0.8 / 0.2.
- **Field-weighted BM25** (`title ×2`, `section ×1.5`, `content ×1`), fused in at 0.15. It makes no measurable difference to ordinary questions and is there for terms the model has never seen.
- **Exact codes first.** A question naming a code that is in the index, such as `MEETING_LOCKED`, gets the pages containing it at the top.
- **The product's own name is balanced out.** "Export calls in Gong" is dragged towards every page by the name, but in "Wix Bookings" the name is part of the question. So the question is searched with and without it, averaged.
- **Help with the wording (own key only).** The answering model guesses how the documentation would phrase the question, and the search uses both. The guess affects ranking only, never whether to answer.
- **Article assembly.** Matched passages are grouped by page and joined with their neighbours, so a citation is a document and the numbers in the answer match the source cards.
- **Deciding is separate from ranking.** `src/retrieval/evidence.ts` turns the best similarity and the share of the question's subject found in the results into a confidence. Below 0.45 Sherpa declines, from 0.65 it answers plainly, and in between it says the match was weak.

Keyword query expansion, cross-encoder reranking and a larger embedding model were each measured and made no difference on real questions. Learned pick priors and the section boost were never measured. None of them is here.

### How well it works

**On real customer questions.** [WixQA](https://arxiv.org/abs/2505.08643) is the Wix help centre (6,221 articles) with 400 real customer questions, half of them support tickets answered by experts. These are the half never used for tuning:

| | Without a model | With your own key |
|---|---|---|
| Expert's page in the top 3 | 58.5% | 67.0% |
| Expert's page in the top 5 | 67.0% | 74.5% |
| Wrongly declined | 2.0% | 2.0% |

Often another page answers the question just as well. Judged on content, the top three pages contained the answer for 80% of tickets with a key.

**Written answers**, by Claude Haiku on held-out tickets, graded by Claude Sonnet against the expert's answer (90 tickets):

| Correct | Partly correct | Wrong | Declined | Makes a claim the pages don't support |
|---|---|---|---|---|
| 78% | 10% | 1% | 11% | 9% |

Of 90 questions the docs do not cover, the same model answered none: it declined 83 outright, and for 7 said the docs do not cover it and named the nearest topic.

Not measured: answers from Chrome's on-device model, other providers' models, and grading by people. Wix is well known, so a model may know some answers already; on three less known help centres the wording help worked at least as well.

**Speed.** Indexing 60 real pages takes about 3 seconds on an Apple Silicon graphics card and about a minute on its CPU. The default limit of one page a second is then what sets the pace. See [`eval/README.md`](eval/README.md).

### Answer tiers (`src/generator`, PRD 5.8)
- **Tier 0 Search results** — no model, always available; the passage that matched on each of the best pages.
- **Tier 1 Nano** — Chrome built-in Gemini Nano (default), on-device, eviction-aware, context packed to a token budget. The panel offers the download when Chrome has not fetched the model yet.
- **Tier 2 BYOK** — OpenAI / Anthropic / Gemini with your own key (the only egress path).

All three sit behind one `AnswerGenerator` interface; retrieval is agnostic to which is active.

## Privacy (PRD 5.10)

Zero backend, and — unusually for an in-browser RAG tool — **zero egress even on first run**. The ONNX runtime and the model weights are bundled in the extension rather than pulled from jsdelivr and Hugging Face, so the only network traffic is fetching the crawled site itself (as the signed-in user, via session cookies). No telemetry, no accounts. Host access is requested per-site at crawl time, never `<all_urls>` up front. One-click **Delete everything** wipes the database and settings — and reports honestly when another tab is holding the database open, rather than claiming a wipe that didn't happen.

The one exception is opt-in BYOK: with your own key configured, your question and the retrieved passages go to that provider. The UI says so in place. The key is encrypted in storage with a non-extractable key held by the browser, which keeps it out of the settings file but does not protect it from someone who copies the whole browser profile.

Indexed page text is **not** encrypted, on disk or in exports: any key would have to sit beside it. Treat an exported index like the documentation it came from.

## Quality gates

- **`npm test`** covers every pure module, storage and migrations (via fake-indexeddb), the crawl engine, extraction, and the pipeline end to end over a small fixture corpus: Recall@5 ≥ 0.85, false answers ≤ 3%, and no turn that ends with neither an answer nor a refusal. The fixture embedder only counts words, so these catch breakage and say nothing about answer quality.
- **`npm run eval:bench`** measures quality with the real model on real sites. It is run by hand; it is what the table above comes from.
- **Perf budget** (`src/eval/perf.bench.test.ts`): retrieval p95 under 150 ms at 15,000 passages.
- **`scripts/verify-bundle.mjs`** checks what unit tests cannot see: the CSP allows WebAssembly, the runtime and weights ship locally, no HTML or CSS references a remote origin, and nothing is web-accessible.

CI (`.github/workflows/ci.yml`) runs typecheck → layering rules → tests → build → bundle verification.

## Publishing

`npm run build` also writes `artifacts/sherpa-<version>.zip`, ready to upload. It
runs `verify-bundle.mjs` first and refuses to package a build whose CSP or
bundled assets would leave the extension broken on install.

Listing copy, per-permission justifications and the privacy policy live in
[`store/`](./store); [`store/SUBMISSION.md`](./store/SUBMISSION.md) covers the
process and the three things review tends to ask about.

## Behaviour worth knowing

**Asking during a crawl.** Pages become searchable every few seconds while a site is first indexed, and the panel says how many it has. Answers given before the crawl finishes are not cached.

**Refresh.** Only pages whose extracted text changed are embedded again; build ids and timestamps in the HTML are ignored. Vectors of replaced passages are removed at the end of every crawl. It also runs on a schedule (30 days by default), only while the machine is idle, and stops when the user returns.

**Rebuilds.** An index records its embedding model and format. When either is out of date the panel offers a rebuild instead of quietly searching worse.

**Sharing an index.** Export writes the pages and their vectors (one byte per dimension) to a file. Importing it on the same version takes seconds; an export from an older version is upgraded and embedded again.

**Alternatives.** When several pages score alike, they are offered under the answer. Picking one answers from that page alone, even if it scored too low to answer from unprompted.

## Not done

PDF extraction, languages other than English, and documentation versions. No lawyer has reviewed crawling third-party help sites; [`store/LEGAL.md`](./store/LEGAL.md) says what is known and what to ask.
