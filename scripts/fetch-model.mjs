/**
 * Download the embedding model into public/models/ (PRD 5.5.1, 5.5.8).
 *
 * It is fetched at build time rather than committed, to keep 100 MB of binaries
 * out of the repository. The revision and checksums are pinned, so every build ships the
 * same bytes and a changed or tampered file stops the build. The extension
 * itself never downloads anything: what this fetches is packaged with it.
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MODEL = "Xenova/bge-small-en-v1.5";
const REVISION = "ea104dacec62c0de699686887e3f920caeb4f3e3";
// Public file checksums. The allow comments are there because gitleaks reads
// "token…: <hex>" as an API key. The last file is the one for graphics cards.
const SHA256 = {
  "config.json": "fa73f90bf92c8cace1fbcb709626306f2bdbc9ea3e5b5f94b440df9b6aa56350",
  "tokenizer.json": "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66", // gitleaks:allow
  "tokenizer_config.json": "9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3", // gitleaks:allow
  "onnx/model_quantized.onnx": "6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4",
  "onnx/model_fp16.onnx": "4d76223b73a3fd708f009a93a830a6ed5e536b07c77d3c812ba7b35a4988d767",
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
