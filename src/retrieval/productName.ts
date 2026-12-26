/**
 * Ignore the product's own name in a question about its own documentation.
 *
 * On help.gong.io every page is about Gong, so the word tells pages apart no
 * better than "the", but the embedder reads it as the subject. On the benchmark,
 * ending answerable questions with "in <product>" cut hit@3 from 75% to 48%, and
 * uncovered questions that name the product scored like covered ones.
 */

import { contentStems } from "./terms.js";

/** Hosts where the customer's name is the subdomain, as in acme.zendesk.com. */
const PLATFORMS = new Set([
  "zendesk", "freshdesk", "intercom", "gitbook", "readme", "readthedocs", "atlassian", "github", "helpscoutdocs", "notion",
]);

/** "help.gong.io" → "gong", "acme.zendesk.com" → "acme", "docs.acme.co.uk" → "acme". */
export function productName(host: string): string | undefined {
  const labels = host.toLowerCase().split(".");
  if (labels.length < 2 || /^\d+$/.test(labels.at(-1)!)) return undefined;
  const twoPartSuffix = labels.length > 2 && labels.at(-2)!.length <= 3 && labels.at(-1)!.length === 2;
  const name = labels.at(twoPartSuffix ? -3 : -2)!;
  return PLATFORMS.has(name) ? labels.at(-3) : name;
}

export function withoutProductName(question: string, name: string | undefined): string {
  if (!name) return question;
  const escaped = name.replace(/[^a-z0-9]/g, "\\$&");
  const stripped = question
    .replace(new RegExp(`(?<![\\w-])${escaped}(?:['’]s)?(?![\\w-])`, "gi"), " ")
    .replace(/\s+/g, " ")
    .trim();
  // "What is Gong?" is about nothing else, so there the name has to stay.
  return contentStems(stripped).size > 0 ? stripped : question;
}
