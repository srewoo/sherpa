import { expect, it } from "vitest";
import { packVectors, unpackVectors } from "./quantize.js";
import { dot, normalizeInPlace } from "./vecmath.js";

const DIM = 768;
const ROWS = 200;
let seed = 7;
const next = (): number => ((seed = (seed * 48271) % 2147483647) / 2147483647) * 2 - 1;

const vectors = Float32Array.from({ length: DIM * ROWS }, next);
for (let r = 0; r < ROWS; r++) normalizeInPlace(vectors.subarray(r * DIM, (r + 1) * DIM));

it("keeps every row pointing the same way, at unit length", () => {
  const back = unpackVectors(packVectors(vectors, DIM));
  expect(back.length).toBe(vectors.length);
  for (let r = 0; r < ROWS; r++) {
    const row = back.subarray(r * DIM, (r + 1) * DIM);
    expect(dot(vectors, row, r * DIM, DIM)).toBeGreaterThan(0.999);
    expect(dot(back, row, r * DIM, DIM)).toBeCloseTo(1, 4);
  }
});

it("survives an all-zero and an empty input", () => {
  expect([...unpackVectors(packVectors(new Float32Array(4), 4))]).toEqual([0, 0, 0, 0]);
  expect(unpackVectors(packVectors(new Float32Array(0), 4)).length).toBe(0);
});
