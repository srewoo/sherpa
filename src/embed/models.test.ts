import { describe, it, expect } from "vitest";
import { EMBEDDING_MODELS, DEFAULT_EMBEDDING_MODEL_ID, findModel } from "./models.js";

describe("embedding model registry", () => {
  it("has a default that exists in the registry", () => {
    expect(EMBEDDING_MODELS.some((m) => m.id === DEFAULT_EMBEDDING_MODEL_ID)).toBe(true);
  });

  it("ids are unique", () => {
    const ids = EMBEDDING_MODELS.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("falls back to the default for an unknown or missing id", () => {
    expect(findModel("nope/not-a-model").id).toBe(DEFAULT_EMBEDDING_MODEL_ID);
    expect(findModel(undefined).id).toBe(DEFAULT_EMBEDDING_MODEL_ID);
  });

  it("resolves a known id exactly", () => {
    for (const m of EMBEDDING_MODELS) expect(findModel(m.id)).toBe(m);
  });

  it("resolves a model that no longer ships to the current one", () => {
    expect(findModel("Xenova/bge-small-en-v1.5").id).toBe(DEFAULT_EMBEDDING_MODEL_ID);
    expect(findModel("Xenova/all-MiniLM-L6-v2").id).toBe(DEFAULT_EMBEDDING_MODEL_ID);
  });
});
