/**
 * Embeddings as text small enough to put in an export: one byte per dimension
 * instead of four, base64-encoded. An 8,000-chunk index takes about 8 MB.
 */

import { normalizeInPlace } from "./vecmath.js";

export interface PackedVectors {
  readonly dim: number;
  /** Multiply a stored byte by this to recover the component. */
  readonly scale: number;
  readonly data: string;
}

/** Spreading a large array into `fromCharCode` overflows the stack. */
const CHUNK = 0x8000;

export function packVectors(vectors: Float32Array, dim: number): PackedVectors {
  let peak = 0;
  for (const v of vectors) peak = Math.max(peak, Math.abs(v));
  const scale = peak / 127 || 1;
  const bytes = new Uint8Array(vectors.length);
  for (let i = 0; i < vectors.length; i++) bytes[i] = Math.round(vectors[i]! / scale) & 0xff;

  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return { dim, scale, data: btoa(binary) };
}

/** Rows come back at unit length, which the cosine scan assumes. */
export function unpackVectors(packed: PackedVectors): Float32Array {
  const binary = atob(packed.data);
  const out = new Float32Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = ((binary.charCodeAt(i) << 24) >> 24) * packed.scale;
  }
  for (let o = 0; o + packed.dim <= out.length; o += packed.dim) {
    normalizeInPlace(out.subarray(o, o + packed.dim));
  }
  return out;
}
