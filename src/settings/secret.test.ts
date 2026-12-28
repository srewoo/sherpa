import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";

import { prepareSealing, seal, unseal } from "./secret.js";

afterEach(() => vi.restoreAllMocks());

describe("prepareSealing", () => {
  it("leaves no key to make when the first API key is saved", async () => {
    await prepareSealing();
    const make = vi.spyOn(crypto.subtle, "generateKey");
    expect(await unseal(await seal("sk-test"))).toBe("sk-test");
    expect(make).not.toHaveBeenCalled();
  });

  it("agrees on one key when a save overlaps it", async () => {
    const [, sealed] = await Promise.all([prepareSealing(), seal("sk-test")]);
    expect(await unseal(sealed)).toBe("sk-test");
  });
});
