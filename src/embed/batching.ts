/**
 * Embed texts a few at a time, grouped by length.
 *
 * The model pads every text in a call to the longest one, and on one CPU thread
 * padding costs as much as text. Results come back in the order asked for.
 */

const BATCH = 4;

export async function embedByLength(
  texts: readonly string[],
  dim: number,
  run: (batch: readonly string[]) => Promise<Float32Array>,
): Promise<Float32Array> {
  const out = new Float32Array(texts.length * dim);
  const order = texts.map((_, i) => i).sort((a, b) => texts[a]!.length - texts[b]!.length);
  for (let start = 0; start < order.length; start += BATCH) {
    const rows = order.slice(start, start + BATCH);
    const flat = await run(rows.map((i) => texts[i]!));
    rows.forEach((row, j) => out.set(flat.subarray(j * dim, (j + 1) * dim), row * dim));
  }
  return out;
}
