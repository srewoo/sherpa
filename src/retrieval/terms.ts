/** Which words of a question carry its subject, and when two are the same word. */

import { tokenize } from "./bm25.js";

const STOPWORDS = new Set(
  (
    "a an the and or of to in on for with without is are was were be been do does did how what why " +
    "when where which who can could should would i my me we our us you your it its this that these " +
    "those them they their from by at as if into out up so not no there here any some all one two " +
    "have has had will just get got when make let"
  ).split(" "),
);

const ENDINGS: readonly (readonly [string, string])[] = [
  ["ies", "y"], ["sses", "ss"], ["ing", ""], ["edly", ""], ["ed", ""], ["es", ""], ["s", ""], ["ly", ""],
];

/** Crude on purpose: "deleting", "deleted" and "delete" only have to come out equal. */
export function stem(word: string): string {
  let out = word;
  for (const [ending, replacement] of ENDINGS) {
    if (!out.endsWith(ending) || out.length - ending.length < 3) continue;
    if (ending === "s" && out.endsWith("ss")) continue;
    out = out.slice(0, out.length - ending.length) + replacement;
    if (out.length > 3 && out.at(-1) === out.at(-2) && !"lsz".includes(out.at(-1)!)) out = out.slice(0, -1);
    break;
  }
  return out.endsWith("e") && out.length > 3 ? out.slice(0, -1) : out;
}

export function stems(text: string): Set<string> {
  return new Set(tokenize(text).map(stem));
}

export function contentStems(question: string): Set<string> {
  return new Set(tokenize(question).filter((t) => !STOPWORDS.has(t)).map(stem));
}
