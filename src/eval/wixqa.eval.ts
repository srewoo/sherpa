/**
 * Turn WixQA into a corpus and questions Sherpa can be measured on
 * (`npm run eval:wixqa`).
 *
 * WixQA (Cohen et al., 2025, MIT licence, arXiv:2505.08643) is the Wix help
 * centre with 400 customer questions: 200 anonymised support tickets answered by
 * experts, and 200 condensed from support chats. The pages go through Sherpa's
 * own extractor and chunker, as if they had been crawled.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseHTML } from "linkedom";
import { it } from "vitest";
import { z } from "zod";

import { INDEX_FORMAT } from "@/domain/records.js";
import { parseCrawlConfig } from "@/domain/config.js";
import { extractPage } from "@/extract/extract.js";
import { chunkPage } from "@/lib/chunk.js";
import { fnv1a } from "@/lib/hash.js";
import { CORPUS_EXPORT_VERSION, type CorpusExport, type ExportedChunk } from "@/storage/corpusExport.js";
import type { BenchmarkQuestion } from "./benchmark.js";
import { ROOT } from "./loadCorpus.js";

const DIR = join(ROOT, "eval/wixqa");
const SOURCE = "https://huggingface.co/datasets/Wix/WixQA/resolve/d662dc42479c14e202eccd832f8c4b66a035c4cc";
const HOST = "support.wix.com";

const article = z.object({ id: z.string(), url: z.string(), title: z.string(), html_content: z.string() });
const ticket = z.object({ question: z.string(), answer: z.string(), article_ids: z.array(z.string()) });

async function rows<T>(path: string, schema: z.ZodType<T>): Promise<T[]> {
  const file = join(DIR, path.replace(/\//g, "_"));
  if (!existsSync(file)) {
    const res = await fetch(`${SOURCE}/${path}`);
    if (!res.ok) throw new Error(`WixQA ${path}: HTTP ${res.status}`);
    writeFileSync(file, await res.text());
  }
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => schema.parse(JSON.parse(l)));
}

it("prepares WixQA", async () => {
  mkdirSync(DIR, { recursive: true });
  const articles = await rows("wix_kb_corpus/wix_kb_corpus.jsonl", article);
  const urls = new Map(articles.map((a) => [a.id, a.url]));

  const chunks: ExportedChunk[] = articles.flatMap((a) => {
    const { document } = parseHTML(
      `<html><head><title>${a.title}</title></head><body><main><article><h1>${a.title}</h1>${a.html_content}</article></main></body></html>`,
    );
    const page = extractPage(document as unknown as Document, a.url);
    return chunkPage(page.blocks, { title: a.title, breadcrumb: [] }).map((d) => ({
      vectorId: 0,
      text: d.text,
      body: d.body,
      url: a.url,
      headingPath: d.headingPath,
      title: a.title,
      position: d.position,
      contentHash: fnv1a(d.body),
    }));
  });

  const root = `https://${HOST}/`;
  const corpus: CorpusExport = {
    version: CORPUS_EXPORT_VERSION, indexId: "wixqa", host: HOST, root, format: INDEX_FORMAT,
    config: parseCrawlConfig({ root }), exportedAt: 0, pageCount: articles.length,
    chunks: chunks.map((c, vectorId) => ({ ...c, vectorId })),
  };
  writeFileSync(join(DIR, "corpus.json"), JSON.stringify(corpus));

  const questions: (BenchmarkQuestion & { source: string; answer: string })[] = [];
  for (const [source, path] of [["ticket", "wixqa_expertwritten"], ["chat", "wixqa_simulated"]] as const) {
    (await rows(`${path}/test.jsonl`, ticket)).forEach((t, i) =>
      questions.push({
        site: HOST, split: i % 2 === 0 ? "tune" : "heldout", source, question: t.question,
        answerUrls: t.article_ids.map((id) => urls.get(id)!), answer: t.answer,
      }),
    );
  }
  writeFileSync(join(DIR, "questions.json"), JSON.stringify(questions, null, 1));
  process.stdout.write(`${articles.length} articles, ${chunks.length} chunks, ${questions.length} questions\n`);
}, 600_000);
