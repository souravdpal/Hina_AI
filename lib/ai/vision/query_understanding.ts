import { fetchProviderWithRetry } from "../provider-retry";
import { createHash } from "node:crypto";
import { expandImageQueries } from "./query_expansion";
import type { ImageCategory, ImageOrientation, ImageQuerySpec, VisionIntentAction, VisionSearchSession } from "./types";

const REQUEST_WORDS = /\b(?:please|can you|could you|would you|will you|show me|show|find me|find|search for|search|look up|get me|get|pull up|give me|fetch|display|bring up|open up|open|view|i want to see|i want|i need|some|more|another|different|new|now|again|photos of|pictures of|images of|pics of|images|pictures|photos|pics|pic|photo|image)\b/gi;

const STYLE_TERMS = [
  "portrait",
  "professional",
  "studio",
  "candid",
  "natural",
  "editorial",
  "fashion",
  "headshot",
  "red carpet",
  "event",
  "photoshoot",
  "photo shoot",
  "close up",
  "closeup",
  "full body",
  "smiling",
  "vintage",
  "black and white",
  "monochrome",
  "cinematic",
  "official",
  "minimalist",
  "street style",
  "streetwear",
  "casual",
  "everyday",
  "normal clothes",
  "normal look",
  "natural look",
  "natural beauty",
  "everyday look",
  "casual look",
  "off duty",
  "daily wear",
  "outfit",
  "outfits",
  "clothes",
  "clothing",
  "old hollywood",
  "gothic",
  "bohemian",
  "country",
  "glamour",
  "press",
];

const VISUAL_ATTR_RE = /\b(?:smiling|laughing|blonde|brunette|dark hair|redhead|outdoors|indoors|natural light|golden hour|evening|sunglasses|suit|gown|dress|casual|formal|dramatic lighting|soft light|monochrome|black and white|close[- ]up|full[- ]body|normal clothes|normal look|natural look|everyday look|casual look|everyday wear|daily wear|streetwear|outfits?|clothes|clothing)\b/gi;

const ORDINAL_WORDS_RE = /\b(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth)\b/i;
const NUMERIC_ORDINAL_TOKEN_RE = /^\d+(?:st|nd|rd|th)$/i;
const PURE_NUMBER_TOKEN_RE = /^\d+$/;

const STOP = new Set([
  "the", "a", "an", "of", "for", "and", "in", "on", "her", "his", "their", "them", "she", "he", "they",
  "it", "me", "my", "our", "with", "from", "at", "is", "are", "was", "were", "to", "now", "some", "more",
  "like", "similar", "one", "ones", "first", "second", "third", "fourth", "fifth", "sixth", "seventh",
  "eighth", "ninth", "tenth", "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth",
  "sixteenth", "seventeenth", "eighteenth", "nineteenth", "twentieth", "last", "final", "same",
  "different", "another", "these", "those", "this", "that", "please", "very", "really", "best", "high",
  "quality", "resolution", "4k", "hd", "uhd", "just", "only", "view", "open", "save", "favorite",
  "favourite", "bookmark", "hide", "remove", "reject", "result", "results", "number", "no",
]);

const PRONOUN_RE = /\b(?:her|hers|she|him|his|he|them|their|theirs|they|it|its|that|this|these|those|ones?)\b/i;

const ORDINAL_MAP: Record<string, number> = {
  first: 0, one: 0,
  second: 1, two: 1,
  third: 2, three: 2,
  fourth: 3, four: 3,
  fifth: 4, five: 4,
  sixth: 5, six: 5,
  seventh: 6, seven: 6,
  eighth: 7, eight: 7,
  ninth: 8, nine: 8,
  tenth: 9, ten: 9,
  eleventh: 10,
  twelfth: 11,
  thirteenth: 12,
  fourteenth: 13,
  fifteenth: 14,
  sixteenth: 15,
  seventeenth: 16,
  eighteenth: 17,
  nineteenth: 18,
  twentieth: 19,
};

const REFERENCE_PHRASE_RE = /\b(?:more like|similar to|the same as|same vibe as|same style as|in the style of|in a|in an|like the|like this|like that|from the|from that|in that)\b/i;

function isOrdinalOrIndexOnly(value: string): boolean {
  const cleaned = value.trim().toLowerCase();
  if (!cleaned) return true;
  const tokens = words(cleaned);
  if (!tokens.length) return true;
  return tokens.every(
    (token) =>
      STOP.has(token) ||
      token in ORDINAL_MAP ||
      NUMERIC_ORDINAL_TOKEN_RE.test(token) ||
      PURE_NUMBER_TOKEN_RE.test(token),
  );
}

export function words(text: string) {
  return text.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function stableImageResultId(imageUrl: string, sourceUrl = "") {
  return createHash("sha256").update(imageUrl.trim() + "\n" + sourceUrl.trim()).digest("hex").slice(0, 24);
}

export function imageQueryTokens(query: string) {
  return [
    ...new Set(
      words(query).filter(
        (word) =>
          word.length > 1 &&
          !STOP.has(word) &&
          !NUMERIC_ORDINAL_TOKEN_RE.test(word) &&
          !PURE_NUMBER_TOKEN_RE.test(word),
      ),
    ),
  ];
}

function chooseCategory(text: string): ImageCategory {
  if (/\b(?:candid|paparazzi|street style|off guard|unposed)\b/i.test(text)) return "candid";
  if (/\b(?:photoshoot|photo shoot|magazine shoot)\b/i.test(text)) return "photoshoot";
  if (/\b(?:professional|studio|headshot|corporate|business)\b/i.test(text)) return "professional";
  if (/\b(?:editorial|fashion|vogue|elle|harpers)\b/i.test(text)) return "editorial";
  if (/\b(?:event|premiere|red carpet|concert|gala|oscars|festival)\b/i.test(text)) return "event";
  if (/\b(?:portrait|portraits)\b/i.test(text)) return "portrait";
  if (/\b(?:lifestyle|daily|casual|everyday|normal clothes|streetwear|outfits?|clothes|clothing)\b/i.test(text)) return "lifestyle";
  if (/\b(?:landscape|mountain|forest|ocean|nature|sunset|wildlife)\b/i.test(text)) return "nature";
  if (/\b(?:architecture|building|interior|cityscape|skyline)\b/i.test(text)) return "architecture";
  if (/\b(?:product|sneaker|watch|camera|bottle|mockup)\b/i.test(text)) return "product";
  if (/\b(?:artwork|painting|sculpture|illustration|sketch)\b/i.test(text)) return "artwork";
  return "general";
}

export function extractOrdinalIndex(request: string, resultCount = 0): number | undefined {
  const lower = request.toLowerCase();

  if (/\b(?:last|final)\s+(?:one|image|photo|picture|pic|result)\b|\bthe\s+last\b/i.test(lower)) {
    return resultCount > 0 ? resultCount - 1 : undefined;
  }

  // Word ordinals: first .. twentieth
  const wordMatch = lower.match(new RegExp(`\\b(?:the\\s+)?(${Object.keys(ORDINAL_MAP).join("|")})\\b`, "i"));
  if (wordMatch?.[1] && wordMatch[1] in ORDINAL_MAP) {
    return ORDINAL_MAP[wordMatch[1]];
  }

  // Any numeric ordinal: 1st, 2nd, 3rd, 4th, 11th, 14th, 21st, 99th...
  const numericOrdinalMatch = lower.match(/\b(\d{1,3})(?:st|nd|rd|th)\b/i);
  if (numericOrdinalMatch?.[1]) {
    const idx = Number(numericOrdinalMatch[1]) - 1;
    return Number.isInteger(idx) && idx >= 0 ? idx : undefined;
  }

  // Explicit labeled index: "image 14", "photo #14", "result 14", "number 14", "#14"
  const labeledMatch = lower.match(/\b(?:image|photo|picture|pic|result|number|no\.?)\s*#?\s*(\d{1,3})\b|(?:^|\s)#(\d{1,3})\b/i);
  const labeledNum = labeledMatch?.[1] ?? labeledMatch?.[2];
  if (labeledNum) {
    const idx = Number(labeledNum) - 1;
    return Number.isInteger(idx) && idx >= 0 ? idx : undefined;
  }

  // Reference phrase with a bare number: "more like 14", "similar to the 14", "like 14"
  const refNumberMatch = lower.match(/\b(?:more like|similar to|same as|like|open|view|save|bookmark|hide|remove|reject)\s+(?:the\s+)?(\d{1,3})(?!\s*(?:images?|photos?|pictures?|pics?|results?|k|px|x\d))\b/i);
  if (refNumberMatch?.[1]) {
    const idx = Number(refNumberMatch[1]) - 1;
    return Number.isInteger(idx) && idx >= 0 ? idx : undefined;
  }

  return undefined;
}

export function extractSubject(text: string) {
  const cleaned = text
    .replace(/\b(?:without|exclude|excluding|except|no)\b[^,.;!?]*/gi, " ")
    .replace(REQUEST_WORDS, " ")
    .replace(/\b(?:more like|similar to|the same as|same vibe as|same style as|from the|from that|in that|in the style of|in a|in an|like the|like this|like that|like)\b/gi, " ")
    .replace(/\b(?:image|photo|picture|pic|result|number|no\.?)\s*#?\s*\d{1,3}\b/gi, " ")
    .replace(/#\d{1,3}\b/gi, " ")
    .replace(/\(\s*\d{1,3}\s*(?:images?|photos?|pictures?|pics?)?\s*\)/gi, " ")
    .replace(/\b\d{1,3}(?:st|nd|rd|th)\b/gi, " ")
    .replace(/\b\d{1,3}\b(?!\s*[x×]\s*\d)/gi, " ")
    .replace(/\b(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|last|final|one|ones|image|result|photo|picture|pic|pics|photos|pictures|images|set|gallery|collection|batch)\b/gi, " ")
    .replace(/\b(?:professional|studio|candid|portrait|portraits|photoshoot|photo shoot|editorial|fashion|headshot|red carpet|event|premiere|lifestyle|close ?up|full body|smiling|black and white|monochrome|vintage|cinematic|official|natural|4k|hd|uhd|high resolution|high quality|vertical|horizontal|landscape|square|tall|wide|vibe|vibes|style|similar|same|casual|everyday|normal|real|simple|clothes|clothing|outfit|outfits|streetwear|daily wear|old hollywood|gothic|bohemian|country|formal|wearing|wear|dress|dressed|look|looks|beauty|beautiful|cute|pretty|gorgeous|handsome|stunning|lovely|adorable|hot|cool|nice|good|great|amazing|awesome|favorite|favourite|charm|charisma|appearance|aesthetic|mood)\b/gi, " ")
    .replace(/\b(?:i|love|also|really|think|her|hers|she|him|his|he|them|their|theirs|they|it|its|this|that|these|those|just|only|me|you|my|your|the)\b/gi, " ")
    .replace(/[.,!?;:()[\]{}#"]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return isOrdinalOrIndexOnly(cleaned) ? "" : cleaned;
}

function inferSubjectFromHistory(history: Array<{ role: "user" | "assistant"; content: string }> = []): string {
  // Scan recent turns in reverse for either proper nouns (e.g. "Emilia Clarke") or prior subject queries.
  for (const turn of [...history].reverse().slice(0, 8)) {
    const text = turn.content.trim();
    if (!text) continue;
    const candidateFromDirect = extractSubject(text);
    // Prefer multi-word capitalized proper noun phrases first (e.g., "Emilia Clarke", "Tokyo Tower")
    const properNounMatch = text.match(/\b([A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+){1,3})\b/);
    if (properNounMatch) {
      const phrase = properNounMatch[1].trim();
      if (!/^(?:Show Me|Find Me|More Like|Dione AI|Dione Vision|New Conversation|Open The|Save The)$/i.test(phrase)) {
        return phrase;
      }
    }
    if (turn.role === "user" && candidateFromDirect && imageQueryTokens(candidateFromDirect).length >= 1) {
      const tokens = imageQueryTokens(candidateFromDirect);
      if (tokens.length <= 5) return candidateFromDirect;
    }
  }
  return "";
}

function detectAction(request: string, previous?: VisionSearchSession, targetIndex?: number): VisionIntentAction {
  const lower = request.trim().toLowerCase();

  // Direct action on an existing result index
  if (previous?.results.length && targetIndex !== undefined && targetIndex >= 0 && targetIndex < previous.results.length) {
    if (
      (/^(?:please\s+)?(?:open|view|show|enlarge|expand|zoom|inspect)\b/i.test(lower) ||
        /\b(?:open|view|expand|zoom)\s+(?:the\s+)?(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|\d+(?:st|nd|rd|th)?|#\d+)/i.test(lower)) &&
      !/\b(?:more like|similar to|like)\b/i.test(lower)
    ) {
      return "open_result";
    }
    if (/\b(?:save|favorite|favourite|bookmark|keep)\b/i.test(lower)) {
      return "save_result";
    }
    if (/\b(?:hide|remove|reject|discard|dislike|drop)\b/i.test(lower)) {
      return "reject_result";
    }
  }

  // Pagination ("Show more", "Load more", "More results", "Next")
  if (previous && /^(?:please\s+)?(?:show|load|find|get|give me)?\s*(?:more|more results|more images|more photos|more pictures|more pics|next|next page|keep going|another batch)\s*[.!?]*$/i.test(lower)) {
    return "paginate";
  }

  const extractedSubject = extractSubject(request);
  const refersToTarget = targetIndex !== undefined && (REFERENCE_PHRASE_RE.test(lower) || ORDINAL_WORDS_RE.test(lower) || /\b\d{1,3}(?:st|nd|rd|th)\b/i.test(lower) || /#\d{1,3}\b/.test(lower));

  // Refinement ("More like the 14th", "Similar to #12", "More professional ones", "Show me her candid pictures")
  if (previous && (
    /\b(?:more like|similar to|same vibe|same style|more professional|more candid|more casual|more editorial|try|instead|switch to|refine|filter|exclude|without)\b/i.test(lower)
    || refersToTarget
    || (PRONOUN_RE.test(lower) && !extractedSubject)
    || (!extractedSubject && chooseCategory(lower) !== "general")
    || (!extractedSubject && STYLE_TERMS.some((style) => lower.includes(style)))
    || (PRONOUN_RE.test(lower) && /\b(?:clothes|clothing|outfits?|wearing|wear|looks?|style|casual|everyday|normal|streetwear|fashion|gothic|bohemian|country|vintage|formal)\b/i.test(lower))
  )) {
    return "refine";
  }

  return "search";
}

export function isImageFollowup(request: string) {
  return /\b(?:more|another|again|her|hers|she|him|his|he|their|them|those|these|same|different|professional|candid|portrait|photoshoot|photo shoot|editorial|like|similar|open|show|view|save|favorite|favourite|bookmark|hide|remove|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|casual|everyday|normal clothes|clothes|clothing|outfits?|streetwear|old hollywood|gothic|bohemian|country|\d{1,3}(?:st|nd|rd|th))\b|#\d{1,3}\b/i.test(request);
}

export function understandImageRequest(
  request: string,
  previous?: VisionSearchSession,
  history: Array<{ role: "user" | "assistant"; content: string }> = [],
): ImageQuerySpec {
  const text = request.trim().slice(0, 500);
  const targetIndex = extractOrdinalIndex(text, previous?.results.length ?? 0);
  const action = detectAction(text, previous, targetIndex);

  const selectedResult = previous && targetIndex !== undefined && targetIndex >= 0 && targetIndex < previous.results.length
    ? previous.results[targetIndex]
    : undefined;

  const foundCategory = chooseCategory(text);
  const extractedSubject = extractSubject(text);
  const hasPronoun = PRONOUN_RE.test(text);

  let subject = "";
  let resolvedFromHistory = false;

  if (action === "open_result" || action === "save_result" || action === "reject_result" || action === "paginate") {
    subject = previous?.spec.subject || extractedSubject;
    resolvedFromHistory = Boolean(previous?.spec.subject);
  } else if (action === "refine") {
    subject = extractedSubject || previous?.spec.subject || inferSubjectFromHistory(history);
    resolvedFromHistory = !extractedSubject && Boolean(subject);
  } else if (extractedSubject && !hasPronoun) {
    subject = extractedSubject;
  } else if (hasPronoun || !extractedSubject) {
    subject = extractedSubject || previous?.spec.subject || inferSubjectFromHistory(history);
    resolvedFromHistory = Boolean(subject) && subject !== extractedSubject;
  }

  if (!subject && selectedResult?.title) {
    subject = extractSubject(selectedResult.title);
  }

  const category: ImageCategory =
    foundCategory !== "general"
      ? foundCategory
      : action === "paginate" || action === "refine" || action === "open_result" || action === "save_result" || action === "reject_result"
        ? (previous?.spec.category ?? "general")
        : "general";

  const styleMatches = STYLE_TERMS.filter((style) => text.toLowerCase().includes(style));
  const shouldCarryPreviousStyles = action === "paginate" || (action === "refine" && foundCategory === "general");
  const baseStyles = shouldCarryPreviousStyles ? (previous?.spec.style ?? []) : [];
  const style = [...new Set([...baseStyles, ...styleMatches])];

  const newAttrs = text.match(VISUAL_ATTR_RE)?.map((item) => item.toLowerCase()) ?? [];
  const baseAttrs = action === "paginate" || (action === "refine" && foundCategory === "general")
    ? (previous?.spec.visualAttributes ?? [])
    : [];
  const visualAttributes = [...new Set([...baseAttrs, ...newAttrs])];

  const excludedMatch = text.match(/\b(?:without|exclude|excluding|except|no)\s+([^,.;!?]+)/i)?.[1];
  const excludedTerms = excludedMatch
    ?.split(/\s+(?:and|or)\s+|,\s*/i)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean) ?? [];

  const orientation: ImageOrientation | undefined = /\b(?:vertical|portrait orientation|tall)\b/i.test(text)
    ? "tall"
    : /\b(?:horizontal|landscape|wide)\b/i.test(text)
      ? "wide"
      : /\bsquare\b/i.test(text)
        ? "square"
        : (action === "paginate" || action === "refine" ? previous?.spec.orientation : undefined);

  const resolution = text.match(/\b(\d{3,5})\s*[x×]\s*(\d{3,5})\b/i);
  const minimumWidth = resolution
    ? Number(resolution[1])
    : /\b4k\b/i.test(text)
      ? 2160
      : /\bhd\b/i.test(text)
        ? 1280
        : (action === "paginate" || action === "refine" ? previous?.spec.minimumWidth : undefined) ?? 640;
  const minimumHeight = resolution
    ? Number(resolution[2])
    : /\b4k\b/i.test(text)
      ? 1200
      : /\bhd\b/i.test(text)
        ? 720
        : (action === "paginate" || action === "refine" ? previous?.spec.minimumHeight : undefined) ?? 360;

  const requestedCount = Number(text.match(/\b(\d{1,2})\s+(?:images?|photos?|pictures?|pics?)\b/i)?.[1]);
  const resultCount = Math.max(1, Math.min(90, requestedCount || (action === "paginate" || action === "refine" ? previous?.spec.resultCount : undefined) || 16));

  const exclusions = [...new Set([
    ...(action === "paginate" || action === "refine" ? (previous?.spec.exclusions ?? []) : []),
    ...excludedTerms,
    "fan edits",
    "memes",
    "unrelated people",
    "advertisements",
  ])];

  const partialSpec: Omit<ImageQuerySpec, "queries"> = {
    action,
    subject: subject.trim().replace(/\s+/g, " "),
    subjectIdentity: subject.trim().replace(/\s+/g, " "),
    category,
    visualAttributes,
    style,
    ...(orientation ? { orientation } : {}),
    minimumWidth: Math.max(1, Math.min(8000, minimumWidth)),
    minimumHeight: Math.max(1, Math.min(8000, minimumHeight)),
    resultCount,
    exclusions,
    ...(selectedResult ? { selectedResultId: selectedResult.id } : {}),
    ...(targetIndex !== undefined ? { targetIndex } : {}),
    rawRequest: text,
    resolvedFromHistory,
  };

  const queries = expandImageQueries({
    ...partialSpec,
    ...(action === "refine" && selectedResult ? { selectedTitle: selectedResult.title } : {}),
  });

  return {
    ...partialSpec,
    queries,
  };
}

export async function understandImageRequestWithLLM(
  request: string,
  options: {
    previous?: VisionSearchSession;
    history?: Array<{ role: "user" | "assistant"; content: string }>;
    completionUrl?: string;
    apiKey?: string;
    model?: string;
  },
): Promise<ImageQuerySpec> {
  const baseline = understandImageRequest(request, options.previous, options.history);

  // Use LLM structured extraction only when credentials exist AND the deterministic parser
  // still lacks a concrete subject or sees a pronoun/complex reference.
  if (!options.apiKey?.trim() || !options.completionUrl?.trim()) return baseline;
  if (baseline.subject && !baseline.resolvedFromHistory && baseline.action === "search") return baseline;

  try {
    const normalizedUrl = options.completionUrl.replace(/\/$/, "");
    const endpoint = /\/chat\/completions$/i.test(normalizedUrl) ? normalizedUrl : `${normalizedUrl}/chat/completions`;
    const recentTurns = (options.history ?? []).slice(-6).map((m) => `${m.role}: ${m.content.slice(0, 240)}`).join("\n");
    const previousSummary = options.previous
      ? `Previous search subject="${options.previous.spec.subject}", category="${options.previous.spec.category}", results=${options.previous.results.slice(0, 5).map((r, i) => `[${i + 1}] ${r.title.slice(0, 80)}`).join("; ")}`
      : "None";

    const response = await fetchProviderWithRetry(() => fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${options.apiKey}` },
      signal: AbortSignal.timeout(8_000),
      body: JSON.stringify({
        model: options.model || "gpt-4o-mini",
        temperature: 0.1,
        max_tokens: 300,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: "Extract a structured image search JSON object with fields: subject (string), category (portrait|candid|photoshoot|professional|event|editorial|lifestyle|nature|architecture|product|artwork|general), visualAttributes (string[]), style (string[]), exclusions (string[]), queries (string[] 2-3 targeted image search queries). Resolve pronouns from conversation history. Output JSON only.",
          },
          {
            role: "user",
            content: `History:\n${recentTurns || "None"}\n${previousSummary}\nCurrent request: ${request}`,
          },
        ],
      }),
    }), { maxWaitMs: 90_000 });
    if (!response.ok) return baseline;
    const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
    const content = payload.choices?.[0]?.message?.content;
    if (!content) return baseline;
    const parsed = JSON.parse(content) as Partial<ImageQuerySpec>;
    const subject = typeof parsed.subject === "string" && parsed.subject.trim() ? parsed.subject.trim().slice(0, 120) : baseline.subject;
    const style = Array.isArray(parsed.style) ? [...new Set([...baseline.style, ...parsed.style.filter((s): s is string => typeof s === "string").slice(0, 5)])] : baseline.style;
    const visualAttributes = Array.isArray(parsed.visualAttributes)
      ? [...new Set([...baseline.visualAttributes, ...parsed.visualAttributes.filter((s): s is string => typeof s === "string").slice(0, 5)])]
      : baseline.visualAttributes;
    const merged: Omit<ImageQuerySpec, "queries"> = {
      ...baseline,
      subject,
      subjectIdentity: subject,
      style,
      visualAttributes,
    };
    const queries = Array.isArray(parsed.queries) && parsed.queries.some((q) => typeof q === "string" && q.trim())
      ? [...new Set(parsed.queries.filter((q): q is string => typeof q === "string" && q.trim().length > 2).map((q) => q.trim().slice(0, 160)))].slice(0, 4)
      : expandImageQueries(merged);
    return { ...merged, queries };
  } catch {
    return baseline;
  }
}
