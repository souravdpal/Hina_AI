import { createHash } from "node:crypto";
import { deduplicateVisionResults } from "./deduplication";
import { validateCandidateBatch } from "./image_validator";
import { availableImageProviders, searchAcrossProviders } from "./providers";
import type { ImageSearchProvider, MultiProviderSearchResult } from "./providers/types";
import { analyzeImageBytes } from "./quality";
import { understandImageRequest } from "./query_understanding";
import { DEFAULT_RANKING_WEIGHTS, rankVisionResults } from "./ranking";
import { scoreCandidatesWithClip } from "./relevance";
import {
  getCachedVisionQuery,
  getLatestVisionSearchSession,
  getVisionFeedbackProfile,
  recordVisionFeedback,
  saveVisionSearchSession,
  setCachedVisionQuery,
} from "./store";
import type {
  ImageQuerySpec,
  VisionImageResult,
  VisionProviderStatus,
  VisionSearchDiagnostics,
  VisionSearchOptions,
  VisionSearchSession,
} from "./types";

export interface VisionGalleryResponse {
  action: ImageQuerySpec["action"];
  session: VisionSearchSession;
  pageResults: VisionImageResult[];
  targetResult?: VisionImageResult;
  targetIndex?: number;
  savedIds: string[];
}

function buildCacheKey(spec: ImageQuerySpec, page: number, providerIds: string[]) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        queries: spec.queries,
        page,
        minW: spec.minimumWidth,
        minH: spec.minimumHeight,
        orientation: spec.orientation ?? "",
        providers: providerIds,
      }),
    )
    .digest("hex");
}

function summarizeProviderNames(statuses: VisionProviderStatus[], fallback = "Dione Vision") {
  const okNames = statuses.filter((s) => s.ok && s.count > 0).map((s) => s.name);
  if (!okNames.length) return fallback;
  return okNames.slice(0, 3).join(" + ");
}

export async function searchVisionGallery(input: {
  userId: number;
  request: string;
  conversationId?: string;
  settings?: { searchProvider?: string; searchApiUrl?: string; searchApiKey?: string };
  options?: VisionSearchOptions;
  providers?: ImageSearchProvider[];
  fetchFn?: typeof fetch;
}): Promise<VisionGalleryResponse> {
  const conversationId = input.conversationId || "direct-search";
  const previous = input.options?.previous ?? getLatestVisionSearchSession(input.userId, conversationId);
  const feedback = getVisionFeedbackProfile(input.userId);

  const parsedSpec = understandImageRequest(input.request, previous, input.options?.history);
  const spec: ImageQuerySpec = input.options?.actionOverride
    ? { ...parsedSpec, action: input.options.actionOverride }
    : parsedSpec;

  // 1. Handle direct conversational actions on an existing session
  if (
    previous &&
    (spec.action === "open_result" || spec.action === "save_result" || spec.action === "reject_result")
  ) {
    const idx = spec.targetIndex ?? 0;
    const targetResult = previous.results[idx];
    if (targetResult) {
      const feedbackAction =
        spec.action === "open_result"
          ? "opened"
          : spec.action === "save_result"
            ? "saved"
            : "rejected";
      recordVisionFeedback(input.userId, conversationId, previous.id, targetResult.id, feedbackAction, {
        result: targetResult,
      });

      if (spec.action === "reject_result") {
        const filtered = previous.results.filter((item) => item.id !== targetResult.id);
        const updatedSession = saveVisionSearchSession({
          userId: input.userId,
          conversationId,
          query: previous.query,
          spec: previous.spec,
          results: filtered,
          page: previous.page,
          hasMore: previous.hasMore,
          provider: previous.provider,
          diagnostics: previous.diagnostics,
        });
        return {
          action: spec.action,
          session: updatedSession,
          pageResults: updatedSession.results,
          targetResult,
          targetIndex: idx,
          savedIds: [...getVisionFeedbackProfile(input.userId).savedIds],
        };
      }

      return {
        action: spec.action,
        session: previous,
        pageResults: previous.results,
        targetResult,
        targetIndex: idx,
        savedIds: [...getVisionFeedbackProfile(input.userId).savedIds],
      };
    }
  }

  if (!spec.subject || !spec.queries.length) {
    throw new Error("Describe a visual subject or name what images you want to find.");
  }

  if (spec.action === "refine" && previous?.results[0]) {
    recordVisionFeedback(input.userId, conversationId, previous.id, previous.results[0].id, "refined");
  }

  const page = input.options?.page ?? (spec.action === "paginate" && previous ? previous.page + 1 : 1);
  const activeProviders = availableImageProviders(input.settings, input.providers);
  const providerIds = activeProviders.map((p) => p.id);
  const cacheEligible = !activeProviders[0]?.noCache;
  const cacheKey = buildCacheKey(spec, page, providerIds);

  let multiResult: MultiProviderSearchResult | undefined;
  let cacheHit = false;
  if (cacheEligible) {
    multiResult = getCachedVisionQuery<MultiProviderSearchResult>(cacheKey);
    if (multiResult) cacheHit = true;
  }

  if (!multiResult) {
    const limitPerProvider = Math.min(24, Math.max(8, spec.resultCount + 6));
    multiResult = await searchAcrossProviders({
      queries: spec.queries,
      spec,
      limitPerProvider,
      page,
      settings: input.settings,
      providers: activeProviders,
      excludeImageUrls: (spec.action === "paginate" || spec.action === "refine") && previous
        ? previous.results.map((result) => result.imageUrl)
        : [],
    });
    if (cacheEligible && !multiResult.noCache && multiResult.results.length > 0) {
      setCachedVisionQuery(cacheKey, multiResult, 600);
    }
  }

  if (!multiResult.results.length && multiResult.statuses.length && multiResult.statuses.every((s) => !s.ok)) {
    const firstError = multiResult.statuses.find((s) => s.error)?.error || "All image providers failed.";
    throw new Error(firstError);
  }

  // Deduplicate raw provider results before probing bytes
  const priorIds = [
    ...(input.options?.excludeResultIds ?? []),
    ...((spec.action === "paginate" || spec.action === "refine") && previous ? previous.results.map((r) => r.id) : []),
  ];
  const priorUrls = (spec.action === "paginate" || spec.action === "refine") && previous ? previous.results.map((r) => r.imageUrl) : [];
  const priorHashes = (spec.action === "paginate" || spec.action === "refine") && previous
    ? previous.results.map((r) => r.perceptualHash).filter((h): h is string => Boolean(h))
    : [];

  const preDeduped = deduplicateVisionResults(multiResult.results, {
    priorIds,
    priorUrls,
    priorHashes,
  });

  // Rank provider metadata first so byte downloads and sharpness checks are
  // limited to a relevant shortlist instead of following provider order.
  const shortlist = rankVisionResults(
    preDeduped,
    spec,
    input.options?.weights ?? DEFAULT_RANKING_WEIGHTS,
    feedback,
    { requireIntentMatch: false },
  );

  // Validate image URLs, MIME types, dimensions, and sharpness on a small shortlist.
  let sharpnessProbeCount = 0;
  const validateBytes = input.options?.validateBytes ?? process.env.HINA_VISION_VALIDATE_BYTES !== "0";
  const validation = await validateCandidateBatch(shortlist.results, spec, {
    validateBytes,
    maxProbe: Math.min(8, Math.max(4, spec.resultCount * 2)),
    concurrency: 6,
    fetchFn: input.fetchFn,
    onBytes: async (item, bytes) => {
      const qualityMetrics = await analyzeImageBytes(bytes);
      if (typeof qualityMetrics.sharpnessVariance === "number") sharpnessProbeCount++;
      return {
        ...item,
        ...qualityMetrics,
      };
    },
  });

  // Optional CLIP / vision-language relevance scoring
  let clipEnabled = false;
  let postValidation = validation.valid;
  if (input.options?.clipScoring !== false) {
    const clipResult = await scoreCandidatesWithClip(spec, postValidation, { fetchFn: input.fetchFn });
    clipEnabled = clipResult.enabled;
    if (clipResult.enabled) {
      postValidation = postValidation.map((item) => {
        const clipScore = clipResult.scores.get(item.id);
        return typeof clipScore === "number" ? { ...item, clipScore } : item;
      });
    }
  }

  // Second-pass perceptual hash deduplication after image bytes have been hashed
  const deduped = deduplicateVisionResults(postValidation, {
    priorIds,
    priorUrls,
    priorHashes,
  });

  const ranked = rankVisionResults(
    deduped,
    spec,
    input.options?.weights ?? DEFAULT_RANKING_WEIGHTS,
    feedback,
  );

  const rejectedReasons: Record<string, number> = {};
  for (const r of [...shortlist.rejected, ...validation.rejected, ...ranked.rejected]) {
    rejectedReasons[r.reason] = (rejectedReasons[r.reason] ?? 0) + 1;
  }

  const pageResults = ranked.results.slice(0, spec.resultCount);
  const combinedResults = spec.action === "paginate" && previous
    ? [...previous.results, ...pageResults].slice(0, 90)
    : pageResults;

  const hasMore =
    ranked.results.length > pageResults.length ||
    (page < 5 && multiResult.results.length >= Math.max(8, spec.resultCount));

  const diagnostics: VisionSearchDiagnostics = {
    queries: spec.queries,
    providers: multiResult.statuses,
    candidateCount: multiResult.results.length,
    validatedCount: validation.valid.length,
    deduplicatedCount: deduped.length,
    rejectedCount: shortlist.rejected.length + validation.rejected.length + ranked.rejected.length,
    rejectedReasons,
    cacheHit,
    clipEnabled,
    sharpnessProbeCount,
  };

  const displayQuery = spec.category !== "general" && !spec.subject.toLowerCase().includes(spec.category)
    ? `${spec.subject} · ${spec.category}`
    : spec.subject;

  const session = saveVisionSearchSession({
    userId: input.userId,
    conversationId,
    query: displayQuery,
    spec,
    results: combinedResults,
    page,
    hasMore,
    provider: summarizeProviderNames(multiResult.statuses),
    diagnostics,
  });

  return {
    action: spec.action,
    session,
    pageResults,
    savedIds: [...feedback.savedIds],
  };
}
