import { perceptualHashDistance } from "./deduplication";
import { validateResolutionAgainstSpec } from "./image_validator";
import { compositionScore } from "./quality";
import { evaluateSemanticRelevance } from "./relevance";
import type {
  ImageQuerySpec,
  VisionFeedbackProfile,
  VisionImageResult,
  VisionRankDebug,
  VisionRankingWeights,
  VisionScoreBreakdown,
} from "./types";

export type { VisionRankingWeights };

export const DEFAULT_RANKING_WEIGHTS: VisionRankingWeights = {
  semantic: 0.45,
  imageQuality: 0.25,
  resolution: 0.15,
  composition: 0.10,
  sourceReliability: 0.05,
};

function resolutionScore(result: VisionImageResult, spec: ImageQuerySpec): number {
  if (!result.width || !result.height) return 0.45;
  const minW = Math.max(1, spec.minimumWidth);
  const minH = Math.max(1, spec.minimumHeight);
  const ratio = Math.sqrt((result.width / minW) * (result.height / minH));
  return Math.max(0, Math.min(1, ratio / 1.8));
}

function qualityScore(result: VisionImageResult): { score: number; measured: boolean } {
  // When Laplacian sharpness was genuinely measured on image bytes, blend it with pixel density.
  // Never fabricate a high quality score when neither sharpness nor dimensions are known.
  if (typeof result.sharpnessScore === "number" && Number.isFinite(result.sharpnessScore)) {
    const dimBonus = result.width && result.height
      ? Math.max(0, Math.min(1, Math.log10(Math.max(1, result.width * result.height)) / 7.5))
      : 0.5;
    return {
      score: Math.max(0, Math.min(1, result.sharpnessScore * 0.65 + dimBonus * 0.35)),
      measured: true,
    };
  }
  if (result.width && result.height) {
    const area = result.width * result.height;
    return {
      score: Math.max(0.25, Math.min(0.85, Math.log10(Math.max(1, area)) / 8)),
      measured: false,
    };
  }
  return { score: 0.45, measured: false };
}

function sourceReliabilityScore(result: VisionImageResult): number {
  if (result.providerId === "wikimedia") return 0.96;
  if (result.providerId === "unsplash" || result.providerId === "pexels") return 0.92;
  if (result.providerId === "bing" || result.providerId === "google") return 0.82;
  try {
    const host = new URL(result.url || result.imageUrl).hostname.toLowerCase();
    if (/\.(?:gov|edu|museum|org)$/.test(host) || /commons\.wikimedia\.org$|upload\.wikimedia\.org$/.test(host)) return 0.95;
    if (/(?:unsplash\.com|pexels\.com|gettyimages\.com|reuters\.com|apnews\.com|bbc\.co\.uk|nytimes\.com|vogue\.com|vanityfair\.com)$/.test(host)) return 0.9;
    if (/(?:pinterest\.|tumblr\.|blogspot\.|wordpress\.)/.test(host)) return 0.48;
    return 0.62;
  } catch {
    return 0.2;
  }
}

function extractDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function computeFeedbackAdjustment(
  result: VisionImageResult,
  spec: ImageQuerySpec,
  feedback?: VisionFeedbackProfile,
): number {
  if (!feedback) return 0;
  let adj = feedback.resultScores.get(result.id) ?? 0;

  if (spec.category !== "general") {
    adj += (feedback.preferredCategories.get(spec.category) ?? 0) * 0.5;
  }
  for (const style of spec.style) {
    adj += (feedback.preferredStyles.get(style.toLowerCase()) ?? 0) * 0.35;
  }
  const domain = extractDomain(result.url || result.imageUrl);
  if (domain) {
    adj += feedback.preferredDomains.get(domain) ?? 0;
  }
  return Math.max(-0.25, Math.min(0.2, adj));
}

export function rankVisionResults(
  results: VisionImageResult[],
  spec: ImageQuerySpec,
  weightsOverride: Partial<VisionRankingWeights> = {},
  feedback?: VisionFeedbackProfile,
  options: { requireIntentMatch?: boolean } = {},
) {
  const weights: VisionRankingWeights = {
    semantic: weightsOverride.semantic ?? DEFAULT_RANKING_WEIGHTS.semantic,
    imageQuality: weightsOverride.imageQuality ?? DEFAULT_RANKING_WEIGHTS.imageQuality,
    resolution: weightsOverride.resolution ?? DEFAULT_RANKING_WEIGHTS.resolution,
    composition: weightsOverride.composition ?? DEFAULT_RANKING_WEIGHTS.composition,
    sourceReliability: weightsOverride.sourceReliability ?? DEFAULT_RANKING_WEIGHTS.sourceReliability,
  };
  const totalWeight = Object.values(weights).reduce((sum, value) => sum + value, 0) || 1;

  const rejected: Array<{ id: string; reason: string }> = [];

  const ranked = results.flatMap((result) => {
    if (!result.imageUrl) {
      rejected.push({ id: result.id, reason: "missing image URL" });
      return [];
    }

    // Hard rejection from user feedback history
    if (feedback) {
      if (feedback.rejectedResultIds.has(result.id)) {
        rejected.push({ id: result.id, reason: "previously rejected by user" });
        return [];
      }
      if (result.perceptualHash && [...feedback.rejectedHashes].some((h) => perceptualHashDistance(h, result.perceptualHash!) <= 4)) {
        rejected.push({ id: result.id, reason: "similar to previously rejected image" });
        return [];
      }
      const domain = extractDomain(result.url || result.imageUrl);
      if (domain && feedback.rejectedDomains.has(domain)) {
        rejected.push({ id: result.id, reason: "from repeatedly rejected source" });
        return [];
      }
    }

    // Hard resolution gate
    const resCheck = validateResolutionAgainstSpec(result.width, result.height, spec);
    if (!resCheck.ok) {
      rejected.push({ id: result.id, reason: resCheck.reason || "below requested minimum resolution" });
      return [];
    }

    // Semantic gate (soft-scored candidates below 0.45 are kept in a reserve pool
    // only when strict filtering yields fewer than 2 results for a niche query)
    const semanticEval = evaluateSemanticRelevance(result, spec, options);
    if (semanticEval.rejectReason && /excluded|unsafe|adult|nsfw|watermark/i.test(semanticEval.rejectReason)) {
      rejected.push({
        id: result.id,
        reason: semanticEval.rejectReason,
      });
      return [];
    }
    if (semanticEval.semanticScore < 0.25) {
      rejected.push({
        id: result.id,
        reason: semanticEval.rejectReason || "semantic relevance below threshold",
      });
      return [];
    }

    const quality = qualityScore(result);
    const resScore = resolutionScore(result, spec);
    const compScore = compositionScore(result, spec);
    const srcScore = sourceReliabilityScore(result);

    // Relevance dominance guard: attenuate quality/resolution boosts when semantic match is weak
    // so a 4K irrelevant image can never outrank a crisp relevant image.
    const relevanceGate = semanticEval.semanticScore < 0.7 ? semanticEval.semanticScore / 0.7 : 1;
    const gatedQuality = quality.score * relevanceGate;
    const gatedResolution = resScore * relevanceGate;

    const feedbackAdj = computeFeedbackAdjustment(result, spec, feedback);

    const breakdown: VisionScoreBreakdown = {
      semantic: Math.round(semanticEval.semanticScore * 1000) / 1000,
      imageQuality: Math.round(gatedQuality * 1000) / 1000,
      resolution: Math.round(gatedResolution * 1000) / 1000,
      composition: Math.round(compScore * 1000) / 1000,
      sourceReliability: Math.round(srcScore * 1000) / 1000,
      ...(feedbackAdj !== 0 ? { feedbackAdjustment: Math.round(feedbackAdj * 1000) / 1000 } : {}),
    };

    const rawWeighted =
      (breakdown.semantic * weights.semantic +
        breakdown.imageQuality * weights.imageQuality +
        breakdown.resolution * weights.resolution +
        breakdown.composition * weights.composition +
        breakdown.sourceReliability * weights.sourceReliability) /
      totalWeight;

    const score = Math.max(0, Math.min(1, rawWeighted + feedbackAdj));

    const rankDebug: VisionRankDebug = {
      semanticMethod: semanticEval.method,
      ...(typeof semanticEval.clipScore === "number" ? { clipScore: Math.round(semanticEval.clipScore * 1000) / 1000 } : {}),
      subjectCoverage: Math.round(semanticEval.subjectCoverage * 1000) / 1000,
      intentAlignment: Math.round(semanticEval.intentAlignment * 1000) / 1000,
      exclusionPenalty: Math.round(semanticEval.exclusionPenalty * 1000) / 1000,
      sharpnessMeasured: quality.measured,
      ...(typeof result.sharpnessVariance === "number" ? { sharpnessVariance: result.sharpnessVariance } : {}),
      dimensionsVerified: Boolean(result.width && result.height),
      feedbackAdjustment: Math.round(feedbackAdj * 1000) / 1000,
    };

    return [{
      ...result,
      score: Math.round(score * 1000) / 1000,
      scoreBreakdown: breakdown,
      rankDebug,
    }];
  });

  ranked.sort(
    (a, b) =>
      (b.score ?? 0) - (a.score ?? 0) ||
      (b.scoreBreakdown?.semantic ?? 0) - (a.scoreBreakdown?.semantic ?? 0) ||
      (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0),
  );

  // Never pad with low-relevance (< 0.45) results; returning fewer accurate images
  // is always better than showing unrelated images.
  const finalResults = ranked.filter((item) => (item.scoreBreakdown?.semantic ?? 0) >= 0.45);

  return { results: finalResults, rejected, weights };
}
