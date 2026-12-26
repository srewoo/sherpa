import { describe, expect, it } from "vitest";
import { answerability, coverage, type CorpusTerms } from "./evidence.js";
import { FieldedBm25Index } from "./fieldedBm25.js";
import { contentStems, stem } from "./terms.js";

const passage = (body: string) => ({ title: "", headingPath: "", body });
const corpus = (frequencies: Record<string, number>): CorpusTerms => ({
  size: 1000,
  frequency: (s) => frequencies[s] ?? 0,
});

describe("terms", () => {
  it("brings the forms of a word together", () => {
    for (const forms of [["delete", "deleted", "deleting", "deletes"], ["policy", "policies"], ["stop", "stopping"]]) {
      expect(new Set(forms.map(stem)).size).toBe(1);
    }
  });

  it("leaves short words and double-s endings alone", () => {
    expect([stem("sso"), stem("access"), stem("bing")]).toEqual(["sso", "access", "bing"]);
  });

  it("keeps only the words a question is about", () => {
    expect([...contentStems("how do I delete the queue?")]).toEqual(["delet", "queu"]);
  });
});

describe("coverage", () => {
  it("is complete when every content word appears, in any form or field", () => {
    const found = { title: "Queues", headingPath: "", body: "Deleting is permanent." };
    expect(coverage("how do I delete a queue", [found], corpus({}))).toBe(1);
  });

  it("costs more to miss a rare word than a common one", () => {
    const freq = corpus({ record: 500, tiktok: 0 });
    const missesRare = coverage("record tiktok", [passage("record")], freq);
    const missesCommon = coverage("record tiktok", [passage("tiktok")], freq);
    expect(missesRare).toBeLessThan(missesCommon);
  });

  it("is zero for a question with no content words", () => {
    expect(coverage("how do I", [passage("anything")], corpus({}))).toBe(0);
  });
});

describe("answerability", () => {
  it("rises with either signal and stays between 0 and 1", () => {
    const base = answerability(0.6, 0.5);
    expect(answerability(0.7, 0.5)).toBeGreaterThan(base);
    expect(answerability(0.6, 1)).toBeGreaterThan(base);
    expect(answerability(0, 0)).toBeGreaterThanOrEqual(0);
    expect(answerability(1, 1)).toBeLessThanOrEqual(1);
  });
});

it("the keyword index reports how common a stem is, capped at the corpus size", () => {
  const index = FieldedBm25Index.build([
    { id: 0, title: "Delete", section: "", content: "deleting deleted" },
    { id: 1, title: "Other", section: "", content: "nothing here" },
  ]);
  expect(index.size).toBe(2);
  expect(index.frequency("delet")).toBe(2);
  expect(index.frequency("absent")).toBe(0);
});
