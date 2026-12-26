/**
 * Persisted user settings (PRD 5.8, 5.10.5). The BYOK key is stored
 * encrypted (see secret.ts) and never sent anywhere but the chosen provider.
 */

import type { AnswerSettings } from "@/generator/select.js";
import { DEFAULT_EMBEDDING_MODEL_ID, findModel } from "@/embed/models.js";
import { DEFAULT_AUTO_REFRESH_DAYS } from "@/crawl/autoRefresh.js";
import { DEFAULT_FLOORS, type ConfidenceFloors } from "@/retrieval/confidence.js";
import { z } from "zod";
import { log } from "@/lib/log.js";
import { seal, sealedSchema, unseal } from "./secret.js";

export interface Settings {
  readonly answer: AnswerSettings;
  /** Which bundled embedding model to index and query with (PRD 5.5.1). */
  readonly embeddingModel: string;
  /** Confidence bands: refuse below `refuse`, answer plainly from `confident` up. */
  readonly floors: ConfidenceFloors;
  readonly activeIndexId: string | undefined;
  /**
   * Days between automatic incremental refreshes, applied to every index.
   * `null` disables auto-refresh; the Refresh button still works (PRD 5.6.5).
   */
  readonly autoRefreshDays: number | null;
  /**
   * Reuse a stored answer when the same question is asked again.
   *
   * On by default. The cache is keyed on the index's `lastIndexedAt` and on
   * every setting that changes an answer, so a hit can only ever be an answer
   * the current inputs would produce again — which makes "off" a preference
   * about freshness rather than a correctness switch. It exists because that
   * preference is real: someone tuning a model or a prompt wants to see the
   * model run, not a recording of the last time it did.
   */
  readonly cacheAnswers: boolean;
}

const DEFAULTS: Settings = {
  answer: { mode: "auto" },
  embeddingModel: DEFAULT_EMBEDDING_MODEL_ID,
  floors: DEFAULT_FLOORS,
  activeIndexId: undefined,
  autoRefreshDays: DEFAULT_AUTO_REFRESH_DAYS,
  cacheAnswers: true,
};

/**
 * Read the answering config, checking its shape rather than asserting it.
 *
 * This was `s["answer"] as AnswerSettings`, and the cast is what made a whole
 * class of failure invisible. A stored object missing `mode` — a partial write,
 * a record from an older shape, anything — yields `mode: undefined`, which is
 * not `"byok"`, so `byokIssue` reports *no issue*, Nano is selected, and no
 * notice is raised. The panel then states "on-device" beside an Options page
 * showing OpenAI, and neither is lying about what it read.
 *
 * A cast cannot fail. That is precisely why it is the wrong tool for data that
 * crossed a storage boundary.
 */
function readAnswer(stored: Record<string, unknown>): AnswerSettings {
  const raw = stored["answer"];
  if (raw === undefined || raw === null) return DEFAULTS.answer;
  if (typeof raw !== "object") {
    log.warn("settings_answer_not_object", { stored: typeof raw });
    return DEFAULTS.answer;
  }

  const a = raw as Record<string, unknown>;
  const mode = a["mode"];
  if (mode !== "auto" && mode !== "byok") {
    // Recoverable: a key and provider are present, the mode simply isn't. Infer
    // it rather than silently answering on-device with a key sitting right
    // there — and say so, because inferring a privacy-relevant setting is not
    // something to do quietly.
    const inferable =
      typeof a["provider"] === "string" &&
      ((typeof a["apiKey"] === "string" && a["apiKey"] !== "") || a["sealedKey"] !== undefined);
    log.warn("settings_answer_mode_invalid", {
      mode: String(mode),
      resolution: inferable ? "inferred_byok" : "default_auto",
    });
    if (!inferable) return DEFAULTS.answer;
  }

  return {
    // Reached only with a valid mode, or an invalid one we just inferred as
    // byok — so anything that isn't explicitly "auto" is byok here.
    mode: mode === "auto" ? "auto" : "byok",
    ...(typeof a["provider"] === "string"
      ? { provider: a["provider"] as NonNullable<AnswerSettings["provider"]> }
      : {}),
    ...(typeof a["model"] === "string" ? { model: a["model"] } : {}),
    ...(typeof a["apiKey"] === "string" ? { apiKey: a["apiKey"] } : {}),
  };
}

/** Restore the key saved by `saveSettings`. A key that can't be read is a missing key. */
async function openKey(answer: AnswerSettings, stored: unknown): Promise<AnswerSettings> {
  const sealed = sealedSchema.safeParse((stored as { sealedKey?: unknown } | undefined)?.sealedKey);
  if (!sealed.success) return answer;
  try {
    return { ...answer, apiKey: await unseal(sealed.data) };
  } catch (error) {
    log.warn("api_key_unreadable", { error: String(error) });
    return answer;
  }
}

/**
 * Not the old `floors` key. Those were cosine thresholds, and reading 0.7 as a
 * confidence would silently make an upgraded install refuse far more.
 */
function readFloors(stored: Record<string, unknown>): ConfidenceFloors {
  const parsed = bandsSchema.safeParse(stored["confidenceBands"]);
  return parsed.success ? parsed.data : DEFAULT_FLOORS;
}

const bandsSchema = z.object({
  refuse: z.number().min(0).max(1),
  confident: z.number().min(0).max(1),
});

const hasStorage = (): boolean => typeof chrome !== "undefined" && Boolean(chrome.storage?.local);

/** Encrypt a key saved in plain text by an earlier version, the first time it is seen. */
async function sealLegacyKey(): Promise<void> {
  const { answer } = (await chrome.storage.local.get("answer")) as { answer?: AnswerSettings };
  if (!answer?.apiKey) return;
  await saveSettings({ answer }).catch((error: unknown) =>
    log.warn("api_key_seal_failed", { error: String(error) }),
  );
}

export async function loadSettings(): Promise<Settings> {
  /**
   * Falling back to defaults here is right — outside the extension (tests, the
   * dev-server panel) there is no storage to read. Doing it *silently* is not.
   *
   * Every field this returns is a user decision, and the most consequential one
   * says whether queries leave the device. A context that cannot read storage
   * gets `mode: "auto"` and answers on-device while the Options page shows BYOK
   * selected — a disagreement with no error, no notice, and nothing in either
   * console to distinguish it from the user simply not having saved.
   */
  if (!hasStorage()) {
    log.warn("settings_storage_unavailable", { using: "defaults" });
    return DEFAULTS;
  }
  await sealLegacyKey();
  const s = await chrome.storage.local.get([
    "answer",
    "activeIndexId",
    "embeddingModel",
    "autoRefreshDays",
    "confidenceBands",
    "cacheAnswers",
  ]);
  return {
    answer: await openKey(readAnswer(s), s["answer"]),
    floors: readFloors(s),
    activeIndexId: (s["activeIndexId"] as string | undefined) ?? undefined,
    // A model that no longer ships resolves to the one that does.
    embeddingModel: findModel(s["embeddingModel"] as string | undefined).id,
    // `null` means the user switched auto-refresh off, which is not the same as
    // never having chosen — so only a *missing* key falls back to the default.
    autoRefreshDays:
      s["autoRefreshDays"] === undefined
        ? DEFAULTS.autoRefreshDays
        : (s["autoRefreshDays"] as number | null),
    /**
     * Defaults to on, so a missing key is not read as an opt-out.
     *
     * `=== true` would turn every existing install's silence into "caching
     * off", which is wrong: absence is not a decision, and treating it as one silently discards a default the
     * product chose deliberately.
     */
    cacheAnswers: s["cacheAnswers"] !== false,
  };
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  if (!hasStorage()) return;
  const { answer, floors, ...stored } = patch;
  if (floors) Object.assign(stored, { confidenceBands: floors });
  if (answer) {
    const { apiKey, ...rest } = answer;
    Object.assign(stored, { answer: apiKey ? { ...rest, sealedKey: await seal(apiKey) } : answer });
  }
  await chrome.storage.local.set(stored);
}
