/**
 * A hard ceiling on what an eval may spend with a paid provider.
 *
 * Each request reserves its worst case before it is sent and is refused if that
 * could cross the ceiling, so requests in flight cannot add up past it. The
 * total is kept on disk, because several runs share one budget.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";

import type { ModelRate, TokenUsage } from "@/generator/usage.js";

/** Added to each request. Far above any real answer; it bounds a runaway one. */
export const MAX_OUTPUT_TOKENS = 4_000;
/** Low on purpose, so the input estimate is high: English runs nearer four. */
const CHARS_PER_TOKEN = 2.5;

export class SpendCapError extends Error {}

export class SpendCap {
  private spentUsd: number;
  private reservedUsd = 0;

  constructor(private readonly file: string, private readonly capUsd: number, private readonly rate: ModelRate) {
    this.spentUsd = existsSync(file)
      ? z.object({ spentUsd: z.number().nonnegative() }).parse(JSON.parse(readFileSync(file, "utf8"))).spentUsd
      : 0;
  }

  get spent(): number {
    return this.spentUsd;
  }

  cost(usage: Pick<TokenUsage, "promptTokens" | "completionTokens">): number {
    return (usage.promptTokens * this.rate.inputPerMillion + usage.completionTokens * this.rate.outputPerMillion) / 1e6;
  }

  /** Returns a function that replaces the reservation with the real cost, once. */
  reserve(bodyChars: number): (actualUsd?: number) => void {
    const worst = this.cost({ promptTokens: bodyChars / CHARS_PER_TOKEN, completionTokens: MAX_OUTPUT_TOKENS });
    if (this.spentUsd + this.reservedUsd + worst > this.capUsd) {
      throw new SpendCapError(`would pass the $${this.capUsd} cap ($${this.spentUsd.toFixed(2)} spent)`);
    }
    this.reservedUsd += worst;
    let open = true;
    return (actualUsd = worst) => {
      if (!open) return;
      open = false;
      this.reservedUsd -= worst;
      this.spentUsd += actualUsd;
      writeFileSync(this.file, JSON.stringify({ spentUsd: this.spentUsd }));
    };
  }
}
