/**
 * Offscreen query handler. Retrieval needs the embedder + IndexedDB (both live
 * here), and Nano/BYOK generation runs here too, so the whole query→answer path
 * executes in the offscreen doc and streams UI events back to the side panel.
 */

import type { SherpaDatabase } from "@/storage/db.js";
import type { PanelEvent } from "@/shared/answer.js";
import { articleToSource } from "@/shared/answer.js";
import { getEmbedder } from "@/embed/embedder.js";
import { retrieve } from "@/retrieval/retrieve.js";
import { answerQuery } from "@/generator/answerService.js";
import { selectGenerator } from "@/generator/select.js";
import { ExtractiveGenerator } from "@/generator/extractive.js";
import { documentationWording } from "@/retrieval/wording.js";
import { resolveFollowUp } from "@/retrieval/followUp.js";
import { resultCache, cacheKey } from "@/retrieval/cache.js";
import { loadSettings, type Settings } from "@/settings/settings.js";
import { queryLogStore } from "@/gap/queryLog.js";
import { indexRepo } from "@/storage/indexRepo.js";
import { classifyIntent } from "@/retrieval/intent.js";
import { answerCacheStore, answerKey, settingsFingerprint } from "@/storage/answerCache.js";
import { recordSpend } from "@/generator/spendStore.js";
import type { WireSource } from "@/shared/answer.js";

/** One question. A named bag, so two optional strings cannot be swapped silently. */
export interface QueryJob {
  readonly db: SherpaDatabase;
  readonly indexId: string;
  readonly query: string;
  readonly emit: (event: PanelEvent) => void;
  /**
   * Earlier questions in this conversation, most recent first. Retrieval uses
   * them to resolve a follow-up against the turn it depends on.
   */
  readonly recentQuestions?: readonly string[];
  /** Set when the question came from a refinement chip naming an exact page. */
  readonly focusUrl?: string;
  /** The question to answer from the picked page; `query` is then only its label. */
  readonly pickedFor?: string;
  /**
   * Settings as the panel read them.
   *
   * Preferred over reading them here. This document is the only context that
   * read settings for itself, and when its read disagreed with the panel's the
   * failure was invisible: defaults look identical to a user who chose the
   * defaults, so BYOK silently became "answered on-device" with no error and no
   * notice. Falls back to a local read for callers that send nothing.
   */
  readonly settings?: Settings;
  /**
   * The user pressed stop, or the panel went away.
   *
   * Threaded all the way down to the provider fetch, so a cancelled turn stops
   * costing the user money and tokens immediately rather than streaming into a
   * listener nobody is holding any more.
   */
  readonly signal?: AbortSignal;
}

/**
 * The parts of a finished turn worth storing, accumulated as it streams.
 *
 * A named type rather than an inline one because it is read back in three
 * places and reassigned on a mid-turn tier change; inline, the reassignment
 * could not be typed without repeating the whole shape.
 */
interface Cacheable {
  /** Reassigned when the answering tier changes mid-turn (a `restart`). */
  tier: "extractive" | "nano" | "byok";
  sources: readonly WireSource[];
  certainty: "confident" | "uncertain";
  notice?: string;
  /** Deltas append to it as they arrive. */
  text: string;
}

export async function runQuery(job: QueryJob): Promise<void> {
  const {
    db,
    indexId,
    query,
    emit,
    recentQuestions = [],
    focusUrl,
    pickedFor,
    settings: provided,
    signal,
  } = job;
  /**
   * The cheap exit, taken before anything is loaded.
   *
   * Deliberately the first statement in the function: everything below it —
   * the embedder, the index session, a provider call — is work that a greeting has no use for. The gate
   * is a conservative whitelist and never fires on anything punctuated as a
   * question; see `retrieval/intent.ts` for why it is not a classifier.
   *
   * Not logged to the query log either. The gap report exists to find questions
   * the documentation failed to answer, and "hi" is not one of them — counting
   * it would dilute the clusters the report is built to surface.
   */
  const intent = classifyIntent(query);
  if (intent.intent === "small-talk" && intent.reply) {
    emit({ kind: "chat", text: intent.reply });
    emit({ kind: "done" });
    return;
  }

  const settings = provided ?? (await loadSettings());
  /**
   * The signal reaches the generator, not just the loop below.
   *
   * Stopping the `for await` would abandon the *iterator* while leaving the
   * provider request open: the tokens keep arriving, the user keeps paying for
   * them, and the socket stays up until the offscreen document is torn down.
   * Cancelling has to reach the fetch to mean anything.
   */
  const { generator, notice } = await selectGenerator(settings.answer, {
    ...(signal ? { signal } : {}),
    // Fire-and-forget: a counter must never be able to fail an answer.
    onUsage: (usage) => {
      void recordSpend(settings.answer.model ?? "unknown", usage);
    },
  });

  /**
   * Index metadata is read before the embedder, not after.
   *
   * It used to be loaded well past the point where the
   * up to 66 MB of ONNX weights had already been pulled in. The answer cache needs
   * `lastIndexedAt` to build its key, and a cache hit
   * that has loaded the embedder first has saved a model call and nothing else
   * — on the extractive tier, where there is no model call, it would have saved
   * nothing at all. One keyed IDB read is a fair price for skipping everything.
   */
  /**
   * What the model is actually asked.
   *
   * On a pick, `query` is the chip's *label*, a page title. Generating against
   * it would answer the title rather than the question. The user's real question is the one the chip was offered under,
   * so it is what gets answered; the label stays on screen as the visible turn,
   * which is how the conversation reads naturally.
   */
  const asked = pickedFor ?? query;

  const meta = await indexRepo.get(db, indexId);
  const { floors } = settings;

  /**
   * The persistent answer cache: a repeat question costs nothing.
   *
   * Checked here — before the embedder, before retrieval, before any model —
   * because that is the whole point. `retrieval/cache.ts` still covers the
   * within-session case where the search is reused but the text is regenerated;
   * this covers the case the user notices, which is being charged twice.
   *
   * Keyed on `lastIndexedAt`, so a re-crawl can never serve an answer citing a
   * page that has since changed. See `storage/answerCache.ts`.
   */
  const cacheKeyParts = meta
    ? {
        indexId,
        indexedAt: meta.lastIndexedAt,
        query: asked,
        tier: generator.tier,
        model: settings.answer.model ?? "",
        ...(focusUrl ? { focusUrl } : {}),
        settingsFingerprint: settingsFingerprint({
          refuseFloor: floors.refuse,
          confidentFloor: floors.confident,
        }),
      }
    : undefined;
  const cacheId = cacheKeyParts ? answerKey(cacheKeyParts) : undefined;

  // An answer from half a site would outlive the crawl that completes it.
  const cacheAnswers = settings.cacheAnswers && meta?.partial !== true;
  if (cacheAnswers && cacheId) {
    const hit = await answerCacheStore.get(db, cacheId);
    if (hit) {
      emit({
        kind: "sources",
        tier: hit.tier,
        sources: hit.sources as readonly WireSource[],
        certainty: hit.certainty,
        ...(hit.notice ? { notice: hit.notice } : {}),
      });
      // One delta carrying the whole answer. Streaming a cached string token by
      // token would be theatre — pretending to think about something already
      // decided — and the panel renders a single delta identically.
      emit({ kind: "delta", delta: hit.markdown });
      emit({ kind: "done" });
      /**
       * Still logged, and logged as answered.
       *
       * The gap report counts questions the docs failed to answer. A cache hit
       * answered one, and dropping it would quietly under-count the index's
       * successes and skew every cluster the report ranks.
       */
      await queryLogStore.log(db, {
        indexId,
        query,
        topScore: hit.topScore,
        answered: true,
        outcome: "answered",
        ...(focusUrl ? { pickedUrl: focusUrl } : {}),
        ...(pickedFor ? { pickedFor } : {}),
        at: Date.now(),
      });
      return;
    }
  }

  const embedder = await getEmbedder();

  // A picked page needs no searching for, so no help with the wording either.
  const complete = focusUrl ? undefined : generator.complete?.bind(generator);

  // A pick names a page, so there is no reference left to resolve.
  const search = focusUrl ? asked : resolveFollowUp(query, recentQuestions);
  const key = cacheKey({
    indexId,
    search,
    ...(focusUrl ? { focusUrl } : {}),
    worded: complete !== undefined,
  });

  const deps = {
    // Searches the resolved text; the user's own words are what the model
    // answers and what the UI shows.
    retrieve: async (_q: string) => {
      const cached = resultCache.get(key);
      if (cached) return cached;
      const wording =
        complete && meta ? await documentationWording(search, meta.host, complete) : undefined;
      const result = await retrieve(
        {
          db,
          indexId,
          embedder,
          ...(wording ? { wording } : {}),
          ...(focusUrl ? { focusUrl } : {}),
        },
        search,
      );
      resultCache.set(key, result);
      return result;
    },
    generator,
    // Suspends the refusal floor for a page the user explicitly chose — see
    // AnswerServiceDeps.focused.
    ...(focusUrl ? { focused: true } : {}),
    floors,
    /**
     * The tier that cannot decline, held in reserve.
     *
     * Constructed unconditionally and used only if the chosen model refuses —
     * it is a pure function over the articles already in hand, with no model,
     * no network and nothing to load, so building it costs nothing on the
     * ordinary path. `answerQuery` skips it when it *is* the answering tier.
     */
    fallback: new ExtractiveGenerator(),
  };

  let answered = false;
  let topScore = 0;
  let refined = false;
  /**
   * What the cache will store, accumulated as it streams.
   *
   * Captured from the events rather than recomputed afterwards, so what gets
   * cached is exactly what the user saw — including a tier that changed
   * mid-turn and the source cards that were on screen beside it. Recomputing
   * would be a second chance to disagree with the screen.
   */
  let cacheable: Cacheable | null = null;
  for await (const event of answerQuery(deps, asked)) {
    if (event.kind === "delta" && cacheable) {
      cacheable.text += event.delta;
    } else if (event.kind === "restart") {
      // The tier changed and the text so far was discarded — the cached copy
      // has to be discarded with it, or the extract would be stored underneath
      // the refusal sentence it replaced.
      if (cacheable) {
        cacheable.tier = event.tier;
        cacheable.notice = event.notice;
        cacheable.text = "";
      }
    } else if (event.kind === "refusal") {
      // Never cached. A refusal is a judgement about this moment — a provider
      // outage, a model that wouldn't commit — and freezing it for a week would
      // keep answering "no" long after the reason had passed.
      cacheable = null;
    }
    if (event.kind === "sources") {
      answered = true;
      topScore = event.confidence;
      const wire = event.sources.map(articleToSource);
      cacheable = {
        tier: event.tier,
        sources: wire,
        certainty: event.certainty,
        ...(notice ? { notice } : {}),
        text: "",
      };
      emit({
        kind: "sources",
        tier: event.tier,
        sources: wire,
        certainty: event.certainty,
        // Say so when the tier in use isn't the one Settings shows selected.
        ...(notice ? { notice } : {}),
      });
    } else if (event.kind === "refine") {
      refined = true;
      emit(event);
    } else if (event.kind === "refusal") {
      // A model-declined refusal arrives *after* its sources, which already set
      // `answered`. Left alone, the gap report would count a turn the user saw
      // decline as a successful answer — and this is the case it most needs to
      // see, since strong retrieval the model still couldn't use is the sharpest
      // available signal that a page is missing or unclear.
      answered = false;
      topScore = event.confidence;
      emit({
        kind: "refusal",
        nearest: event.nearest.map(articleToSource),
        reason: event.reason,
        // Carried through so the panel can say what actually happened and
        // offer the per-page pick, rather than guessing and dead-ending.
        ...(event.confident ? { confident: event.confident } : {}),
        ...(event.refine ? { refine: event.refine } : {}),
        // Forwarded, not dropped. Without this the panel showed the generic
        // "could not produce an answer" and threw away the provider's own
        // message — the only part that says what to change.
        ...(event.detail ? { detail: event.detail } : {}),
      });
    } else {
      emit(event); // delta | done
    }
  }
  /**
   * Log the query locally for the content-gap report (PRD 5.11.1).
   *
   * `outcome` exists because `answered` alone was misreporting the product. A
   * turn that asked the user to disambiguate logged `answered: false`, so
   * `gap.ts:isGap` filed it as *missing content* — the gap report was
   * recommending pages that already existed, for questions the docs covered.
   * Answering first fixes the miscount; recording the outcome makes it legible.
   *
   * `pickedUrl` is the more valuable half: a chip click is the user labelling
   * which document answered their question, which is a relevance judgement no
   * amount of tuning can synthesise.
   */
  /**
   * Cache the finished answer, if there is one worth keeping.
   *
   * After the log rather than before, and awaited nowhere the user is waiting:
   * the answer is already on screen and `done` has already been emitted, so a
   * slow or failing write costs nothing. Empty text is skipped — an answer with
   * no body is not an answer, and caching one would serve a blank turn for a
   * week.
   */
  if (cacheAnswers && cacheId && cacheable && cacheable.text.trim() !== "") {
    await answerCacheStore.put(db, {
      key: cacheId,
      indexId,
      query: asked,
      tier: cacheable.tier,
      markdown: cacheable.text,
      sources: cacheable.sources,
      certainty: cacheable.certainty,
      topScore,
      ...(cacheable.notice ? { notice: cacheable.notice } : {}),
      at: Date.now(),
      hits: 0,
    });
  }

  await queryLogStore.log(db, {
    indexId,
    query,
    topScore,
    answered,
    outcome: answered ? (refined ? "refined" : "answered") : "refused",
    ...(focusUrl ? { pickedUrl: focusUrl } : {}),
    ...(pickedFor ? { pickedFor } : {}),
    at: Date.now(),
  });
}
