# Sherpa — Local-First Help-Site Answer Engine

A Chrome MV3 extension that crawls a documentation site, indexes it **entirely in the browser**, and answers questions from that index — no servers, no accounts, no per-query cost. Section numbers such as "PRD 5.8" in the code refer to a product spec that is not in this repository.

## Quick start

```bash
npm install
npm test          # unit tests, pipeline checks and perf budgets
npm run build     # → dist/, plus artifacts/sherpa-<version>.zip for the store
```

Then load it in Chrome: `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select `dist/`. On first install Sherpa opens its privacy disclosure; after that the toolbar icon (or `⌘⇧K` / `Ctrl+Shift+K`) opens the side panel, and the **Options** page hosts crawl setup, indexes, unanswered questions and settings.

`npm run build` downloads the embedding model (~110 MB) into `public/models/` the first time, from a pinned revision with checksums; it is too large for GitHub to hold. The built extension contains it and downloads nothing. The build also copies the ONNX runtime out of `node_modules` into `public/ort/`.

## Architecture (PRD §6)

| Context | Responsibility |
|---|---|
| **Side panel** (`src/sidepanel`) | React chat UI — grounded answers, citations, source cards, tier indicator, site switcher |
| **Service worker** (`src/background`) | Thin lifecycle/routing; opens the panel; creates the offscreen doc; resumes crawls on browser startup |
| **Offscreen document** (`src/offscreen`) | The crawl loop + embedding + retrieval + generation (dodges the 30s worker timeout) |
| **Options page** (`src/options`) | First-run disclosure, crawl setup, index management, unanswered questions, settings |
| **IndexedDB** (`src/storage`) | Frontier, pages, chunks, sharded vectors, BM25 blob, query log, registry — versioned schema with migrations |

### The pipeline
`crawl` (`src/crawl`) → `extract` (`src/extract`, Readability + a structure-preserving walker) → `chunk` (`src/lib/chunk`) → `embed` (`src/embed`, transformers.js `bge-base-en-v1.5`, 768-d) → `store` (`src/storage`) → `retrieve` (`src/retrieval`) → `answer` (`src/generator`, 3 tiers).

### Retrieval

- **Dense search over passages and titles.** Every passage is embedded with its page title in front, and each title is embedded on its own as well. The two are blended 0.9 / 0.1.
- **Field-weighted BM25** (`title ×2`, `section ×1.5`, `content ×1`), fused in at 0.15. It makes no measurable difference to ordinary questions and is there for terms the model has never seen.
- **Exact codes first.** A question naming a code that is in the index, such as `MEETING_LOCKED`, gets the pages containing it at the top.
- **The product's own name is ignored.** On help.gong.io the word "Gong" tells pages apart no better than "the", but it misleads the embedder: ending questions with it cut hit@3 from 75% to 48% with an earlier model.
- **Article assembly.** Matched passages are grouped by page and joined with their neighbours, so a citation is a document and the numbers in the answer match the source cards.
- **Deciding is separate from ranking.** `src/retrieval/evidence.ts` turns the best similarity and the share of the question's subject found in the results into a confidence. Below 0.45 Sherpa declines, from 0.65 it answers plainly, and in between it says the match was weak.

Query expansion, HyDE, query rewriting, cross-encoder reranking, learned pick priors and the section boost used to be here. Expansion and reranking were measured and made no difference; the rest had never been measured. All were removed.

### How well it works

Questions held out from tuning, plus 60 exact codes, over three real help centres (2,267 pages), written to avoid the pages' own wording:

| | Before | Now |
|---|---|---|
| Answerable questions wrongly declined | 54.8% | 11.3% |
| Unanswerable questions answered | 25.0% | 16.7% |
| Exact code: right page first | 30.0% | 98.3% |
| Reworded question: right page in the top 3 | 53.2% | 59.7% |
| Reworded question: right page in the top 5 | 64.5% | 62.9% |

Finding the right page for a heavily reworded question is still the weak spot. The larger embedding model is the only change that moved it; with 62 answerable and 36 unanswerable held-out questions, differences of a few points are within chance. The smaller bge-small answered fewer unanswerable questions (8.3%) and found fewer right pages (51.6%).

Indexing takes about 3 seconds of computation a page, so roughly 70 minutes for a 1,400-page site. Pages are searchable as they arrive. The questions were written by Claude, not taken from users. See [`eval/README.md`](eval/README.md).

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

PDF extraction, languages other than English, documentation versions, and WebGPU embedding. The legal position on crawling third-party help sites has not been reviewed; see [`store/SUBMISSION.md`](./store/SUBMISSION.md).
