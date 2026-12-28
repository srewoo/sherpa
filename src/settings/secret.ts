/**
 * Encrypts the provider API key before it is stored.
 *
 * The encryption key is generated here, marked non-extractable and kept in its
 * own IndexedDB database, so no script can read it out and the settings file no
 * longer holds a usable credential. It is not protection against someone who
 * can run code as this extension or who copies the whole browser profile.
 */

import { openDB } from "idb";
import { z } from "zod";

export const SECRET_DB = "sherpa-secret";
const STORE = "keys";
const KEY_ID = "api-key";

export const sealedSchema = z.object({ iv: z.string(), data: z.string() });
export type Sealed = z.infer<typeof sealedSchema>;

async function wrappingKey(): Promise<CryptoKey> {
  const db = await openDB(SECRET_DB, 1, { upgrade: (d) => void d.createObjectStore(STORE) });
  try {
    const existing = (await db.get(STORE, KEY_ID)) as CryptoKey | undefined;
    if (existing) return existing;
    const fresh = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]);
    // Two pages can get here together; `add` lets one win and both use it.
    await db.add(STORE, fresh, KEY_ID).catch(() => {});
    return (await db.get(STORE, KEY_ID)) as CryptoKey;
  } finally {
    // Left open, this would block "Delete everything".
    db.close();
  }
}

/**
 * Create the encryption key ahead of the first save. Making it is the slow part,
 * and a page closed while it was being made lost the API key just pasted.
 */
export async function prepareSealing(): Promise<void> {
  await wrappingKey();
}

const encode = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const decode = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export async function seal(plain: string): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await wrappingKey(),
    new TextEncoder().encode(plain),
  );
  return { iv: encode(iv), data: encode(new Uint8Array(data)) };
}

/** Throws when the value was sealed under a key that no longer exists. */
export async function unseal(sealed: Sealed): Promise<string> {
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: decode(sealed.iv) },
    await wrappingKey(),
    decode(sealed.data),
  );
  return new TextDecoder().decode(plain);
}
