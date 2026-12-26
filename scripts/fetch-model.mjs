/**
 * Download the embedding model into public/models/ (PRD 5.5.1, 5.5.8).
 *
 * It is fetched at build time rather than committed because GitHub refuses files
 * over 100 MB. The revision and checksums are pinned, so every build ships the
 * same bytes and a changed or tampered file stops the build. The extension
 * itself never downloads anything: what this fetches is packaged with it.
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MODEL = "Xenova/bge-base-en-v1.5";
const REVISION = "4d6cd88e18e51a5e020c2c305726d76ada9c03cf";
// Public file checksums. The allow comments are there because gitleaks reads
// "token…: <hex>" as an API key.
const SHA256 = {
  "config.json": "d83c21fa7366994560727112ef0a31d8a2ec1c280c2a3e66326fdb877f64c91e",
  "tokenizer.json": "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66", // gitleaks:allow
  "tokenizer_config.json": "9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3", // gitleaks:allow
  "onnx/model_quantized.onnx": "c9729cc84cbd0e9fecc759505d2be65916c9fe05222d7ea26c65fcb3382af38d",
};

const dest = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "models", MODEL);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

for (const [file, expected] of Object.entries(SHA256)) {
  const target = join(dest, file);
  const existing = await readFile(target).catch(() => null);
  if (existing && sha256(existing) === expected) continue;

  console.log(`fetch-model: downloading ${file}`);
  const res = await fetch(`https://huggingface.co/${MODEL}/resolve/${REVISION}/${file}`);
  if (!res.ok) throw new Error(`fetch-model: ${file} → HTTP ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (sha256(bytes) !== expected) throw new Error(`fetch-model: ${file} does not match its checksum`);

  // Renamed into place, so an interrupted write never looks like a model.
  await mkdir(dirname(target), { recursive: true });
  await writeFile(`${target}.part`, bytes);
  await rename(`${target}.part`, target);
}
console.log(`fetch-model: ${MODEL} ready`);
