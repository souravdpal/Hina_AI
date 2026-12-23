import { imageQueryTokens } from "./query_understanding";
import type { ImageQuerySpec, VisionImageResult } from "./types";

const SPAM_OR_NON_PHOTO_RE = /\b(?:meme|memes|gif|gifs|sticker|stickers|emoji|clipart|cross[- ]?stitch|embroidery|fan\s*edit|fanart|fan\s*art|collage|t-shirt|hoodie|merch|mug|phone\s*case|poster\s+print|sponsored|advertisement|promo\s*banner)\b/i;

const WATERMARK_DOMAINS = /(?:shutterstock\.com|istockphoto\.com|alamy\.com|123rf\.com|dreamstime\.com|depositphotos\.com|vecteezy\.com)$/i;

export interface SemanticEvaluation {
  semanticScore: number;
  subjectCoverage: number;
  intentAlignment: number;
  exclusionPenalty: number;
  method: "clip" | "lexical_intent" | "hybrid";
  clipScore?: number;
  rejectReason?: string;
}

export function buildSemanticIntentPrompt(spec: ImageQuerySpec): string {
  const parts = [
    spec.subjectIdentity || spec.subject,
    spec.category !== "general" ? spec.category : "",
    ...spec.style,
    ...spec.visualAttributes,
  ].filter(Boolean);
  return parts.join(", ");
}

/**
 * Optional CLIP / Vision-Language embedding scorer.
 * Calls a configured CLIP scoring endpoint (`HINA_CLIP_ENDPOINT`) when available.
 * Returns a map of resultId -> cosine similarity normalized to [0, 1].
 */
export async function scoreCandidatesWithClip(
  spec: ImageQuerySpec,
  candidates: VisionImageResult[],
  options: { endpoint?: string; fetchFn?: typeof fetch; timeoutMs?: number } = {},
): Promise<{ scores: Map<string, number>; enabled: boolean }> {
  const endpoint = (options.endpoint ?? process.env.HINA_CLIP_ENDPOINT ?? "").trim();
  if (!endpoint || !candidates.length) {
    return { scores: new Map(), enabled: false };
  }

  const fetchFn = options.fetchFn ?? fetch;
  const intentPrompt = buildSemanticIntentPrompt(spec);
  if (!intentPrompt) return { scores: new Map(), enabled: false };

  try {
    const response = await fetchFn(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(process.env.HINA_CLIP_API_KEY?.trim()
          ? { Authorization: `Bearer ${process.env.HINA_CLIP_API_KEY.trim()}` }
          : {}),
      },
      body: JSON.stringify({
        query: intentPrompt,
        exclusions: spec.exclusions,
        images: candidates.slice(0, 32).map((item) => ({
          id: item.id,
          url: item.thumbnailUrl || item.imageUrl,
          title: item.title,
        })),
      }),
      signal: AbortSignal.timeout(options.timeoutMs ?? 6_000),
      cache: "no-store",
    });
    if (!response.ok) return { scores: new Map(), enabled: false };

    const data = (await response.json()) as { scores?: Record<string, number> };
    const scores = new Map<string, number>();
    if (data?.scores && typeof data.scores === "object") {
      for (const [id, rawScore] of Object.entries(data.scores)) {
        const val = Number(rawScore);
        if (Number.isFinite(val)) {
          scores.set(id, Math.max(0, Math.min(1, val)));
        }
      }
    }
    return { scores, enabled: scores.size > 0 };
  } catch {
    return { scores: new Map(), enabled: false };
  }
}

export function evaluateSemanticRelevance(
  result: VisionImageResult,
  spec: ImageQuerySpec,
  options: { requireIntentMatch?: boolean } = {},
): SemanticEvaluation {
  const haystack = `${result.title} ${result.content} ${result.source ?? ""} ${result.attribution ?? ""} ${result.url} ${result.imageUrl}`.toLowerCase();
  const titleAndDesc = `${result.title} ${result.content}`.toLowerCase();

  const subjectRaw = (spec.subjectIdentity || spec.subject || "").trim().toLowerCase();
  const subjectTokens = imageQueryTokens(subjectRaw);

  if (!subjectTokens.length) {
    return {
      semanticScore: 0,
      subjectCoverage: 0,
      intentAlignment: 0,
      exclusionPenalty: 0,
      method: "lexical_intent",
      rejectReason: "missing subject identity",
    };
  }

  // 1. Subject identity coverage (word-level matching prevents false substring hits)
  const haystackWords = new Set(haystack.match(/[\p{L}\p{N}]+/gu) ?? []);
  const titleWords = new Set(titleAndDesc.match(/[\p{L}\p{N}]+/gu) ?? []);
  const tokenMatches = (token: string, wordSet: Set<string>, rawText: string) =>
    wordSet.has(token) || (token.length >= 5 && rawText.includes(token));

  const matchedTokens = subjectTokens.filter((token) => tokenMatches(token, haystackWords, haystack));
  const titleMatched = subjectTokens.filter((token) => tokenMatches(token, titleWords, titleAndDesc));
  let subjectCoverage = matchedTokens.length / subjectTokens.length;

  // For multi-word names/subjects (e.g., "Emilia Clarke"), require all core tokens
  // so another person sharing only the first or last name cannot sneak through.
  if (subjectTokens.length === 2 && matchedTokens.length < 2) {
    return {
      semanticScore: subjectCoverage * 0.4,
      subjectCoverage,
      intentAlignment: 0,
      exclusionPenalty: 0,
      method: "lexical_intent",
      rejectReason: "subject identity did not match",
    };
  }
  if (subjectTokens.length > 2 && subjectCoverage < 0.65) {
    return {
      semanticScore: subjectCoverage * 0.45,
      subjectCoverage,
      intentAlignment: 0,
      exclusionPenalty: 0,
      method: "lexical_intent",
      rejectReason: "subject identity did not match",
    };
  }

  // Require the image's own title/description to reference the subject for multi-word subjects
  // (prevents random images on an unrelated page or URL-only matches from sneaking in).
  if (subjectTokens.length >= 2 && titleMatched.length === 0) {
    return {
      semanticScore: 0.2,
      subjectCoverage: 0.25,
      intentAlignment: 0,
      exclusionPenalty: 0,
      method: "lexical_intent",
      rejectReason: "subject not present in image title or description",
    };
  }
  if ((result.providerId === "web-scrape" || result.providerId === "openverse") && titleMatched.length < subjectTokens.length) {
    return {
      semanticScore: 0.2,
      subjectCoverage: titleMatched.length / subjectTokens.length,
      intentAlignment: 0,
      exclusionPenalty: 0,
      method: "lexical_intent",
      rejectReason: "noisy provider result lacked full subject in title",
    };
  }

  // Bonus for exact phrase match or title match
  if (subjectRaw.length > 3 && titleAndDesc.includes(subjectRaw)) {
    subjectCoverage = Math.min(1, subjectCoverage + 0.1);
  } else if (titleMatched.length === 0) {
    subjectCoverage = Math.max(0.35, subjectCoverage * 0.75);
  }

  // 2. Exclusions & spam/fan-edit/ad check
  const requestedText = [spec.rawRequest ?? "", spec.category, ...spec.style].join(" ").toLowerCase();
  const wantsNonPhoto = /\b(?:gif|meme|sticker|logo|icon|illustration|clipart|fanart|wall?a?p+a?p+e?r|wal+paper)\b/i.test(requestedText);

  if (!wantsNonPhoto && SPAM_OR_NON_PHOTO_RE.test(`${result.title} ${result.content}`)) {
    return {
      semanticScore: 0.1,
      subjectCoverage,
      intentAlignment: 0,
      exclusionPenalty: 1,
      method: "lexical_intent",
      rejectReason: "excluded non-photo or spam category",
    };
  }

  for (const excluded of spec.exclusions) {
    const clean = excluded.trim().toLowerCase();
    if (!clean || ["fan edits", "memes", "unrelated people", "advertisements"].includes(clean)) continue;
    if (titleAndDesc.includes(clean)) {
      return {
        semanticScore: 0.15,
        subjectCoverage,
        intentAlignment: 0,
        exclusionPenalty: 1,
        method: "lexical_intent",
        rejectReason: `matched user exclusion (${clean})`,
      };
    }
  }

  let exclusionPenalty = 0;
  try {
    const imgHost = new URL(result.imageUrl).hostname.toLowerCase();
    const pageHost = new URL(result.url).hostname.toLowerCase();
    if (WATERMARK_DOMAINS.test(imgHost) || WATERMARK_DOMAINS.test(pageHost)) {
      exclusionPenalty += 0.22;
    }
  } catch { /* ignore */ }

  // 3. Intent & style alignment
  const intentTerms = [
    ...(spec.category !== "general" ? [spec.category] : []),
    ...spec.style,
    ...spec.visualAttributes,
  ]
    .flatMap((term) => imageQueryTokens(term))
    .filter((term, idx, arr) => arr.indexOf(term) === idx);

  const intentText = [...spec.style, ...spec.visualAttributes].join(" ").toLowerCase();
  if (/\b(?:normal clothes|everyday|daily wear|casual|streetwear|outfits?)\b/i.test(intentText)) {
    intentTerms.push("casual", "everyday", "street", "outfit", "clothing", "off-duty");
  }
  if (/\b(?:old hollywood|vintage glamour|classic hollywood)\b/i.test(intentText)) {
    intentTerms.push("vintage", "glamour", "classic", "red carpet");
  }
  if (/\b(?:gothic|dark romantic)\b/i.test(intentText)) {
    intentTerms.push("gothic", "dark", "black", "alternative");
  }
  const uniqueIntentTerms = [...new Set(intentTerms)];

  let intentAlignment = 0.65; // Neutral baseline when general query has no style qualifiers
  if (uniqueIntentTerms.length > 0) {
    const matchedIntent = uniqueIntentTerms.filter((term) => haystack.includes(term));
    intentAlignment = 0.35 + 0.65 * (matchedIntent.length / uniqueIntentTerms.length);
    if (options.requireIntentMatch !== false && !matchedIntent.length && (spec.style.length || spec.visualAttributes.length) && typeof result.clipScore !== "number") {
      return {
        semanticScore: subjectCoverage * 0.68 + intentAlignment * 0.32,
        subjectCoverage,
        intentAlignment,
        exclusionPenalty,
        method: "lexical_intent",
        rejectReason: "requested visual style was not found in result metadata",
      };
    }
  }

  // Style/aspect harmony boost
  if ((spec.category === "portrait" || spec.category === "photoshoot") && result.width && result.height) {
    const aspect = result.width / result.height;
    if (aspect <= 1.2) intentAlignment = Math.min(1, intentAlignment + 0.08);
  }

  // 4. Combine lexical intent with CLIP score when available
  const lexicalScore = Math.max(0, Math.min(1, subjectCoverage * 0.68 + intentAlignment * 0.32 - exclusionPenalty));
  let semanticScore = lexicalScore;
  let method: SemanticEvaluation["method"] = "lexical_intent";

  if (typeof result.clipScore === "number" && Number.isFinite(result.clipScore)) {
    // Keep subject identity anchor strong (35% lexical subject/intent + 65% CLIP)
    semanticScore = Math.max(0, Math.min(1, result.clipScore * 0.65 + lexicalScore * 0.35 - exclusionPenalty * 0.5));
    method = "hybrid";
  }

  return {
    semanticScore,
    subjectCoverage,
    intentAlignment,
    exclusionPenalty,
    method,
    ...(typeof result.clipScore === "number" ? { clipScore: result.clipScore } : {}),
  };
}
