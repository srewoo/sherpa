import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadNano, nanoState } from "./nano.js";
import type { LanguageModelOptions, LanguageModelStatic } from "./prompt-api.js";

afterEach(() => vi.unstubAllGlobals());

describe("the on-device model", () => {
  it("is unavailable, and cannot be downloaded, without the Prompt API", async () => {
    vi.stubGlobal("LanguageModel", undefined);
    expect(await nanoState()).toBe("unavailable");
    await expect(downloadNano(() => {})).rejects.toThrow("no built-in model");
  });

  it("reports download progress and releases the session it had to open", async () => {
    const destroy = vi.fn();
    vi.stubGlobal("LanguageModel", {
      availability: async () => "downloadable",
      create: async (options?: LanguageModelOptions) => {
        const target = new EventTarget();
        options?.monitor?.(target);
        for (const loaded of [0.5, 1]) target.dispatchEvent(Object.assign(new Event("downloadprogress"), { loaded }));
        return { destroy } as never;
      },
    } satisfies LanguageModelStatic);
    const seen: number[] = [];
    await downloadNano((fraction) => seen.push(fraction));
    expect(await nanoState()).toBe("downloadable");
    expect(seen).toEqual([0.5, 1]);
    expect(destroy).toHaveBeenCalledOnce();
  });
});
