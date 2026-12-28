import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { SpendCap, SpendCapError } from "./spendCap.js";

const RATE = { inputPerMillion: 1, outputPerMillion: 10, verifiedOn: "2026-12-28" };
// 2.5M characters reserve $1 of input, plus $0.04 for the output allowance.
const DOLLAR = 2_500_000;
const file = (): string => join(mkdtempSync(join(tmpdir(), "cap-")), "spend.json");

describe("SpendCap", () => {
  it("counts requests still in flight against the cap", () => {
    const cap = new SpendCap(file(), 2, RATE);
    cap.reserve(DOLLAR);
    expect(() => cap.reserve(DOLLAR)).toThrow(SpendCapError);
  });

  it("replaces a reservation with the real cost, once", () => {
    const cap = new SpendCap(file(), 2, RATE);
    const settle = cap.reserve(DOLLAR);
    settle(0.1);
    settle(5);
    expect(cap.spent).toBeCloseTo(0.1);
    expect(() => cap.reserve(DOLLAR)).not.toThrow();
  });

  it("charges the worst case when the real cost is unknown", () => {
    const cap = new SpendCap(file(), 2, RATE);
    cap.reserve(DOLLAR)();
    expect(cap.spent).toBeCloseTo(1.04);
  });

  it("remembers the total between runs", () => {
    const path = file();
    new SpendCap(path, 2, RATE).reserve(DOLLAR)(1.5);
    expect(() => new SpendCap(path, 2, RATE).reserve(DOLLAR)).toThrow(SpendCapError);
  });
});
