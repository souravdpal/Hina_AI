import { fetchProviderWithRetry } from "./provider-retry";
import { getSettings } from "@/lib/setting/settings";
import { runSkillFunction } from "@/lib/ai/skills";
import { imageResultMatches, imageSearchAnchor } from "@/lib/ai/image-relevance";
import { searchVisionGallery } from "@/lib/ai/vision/gallery";
import type { ImageQuerySpec, VisionImageResult, VisionProviderStatus, VisionSearchDiagnostics, VisionSearchOptions } from "@/lib/ai/vision/types";

export { groundImageQuery } from "@/lib/ai/image-relevance";

export type SearchKind = "web" | "images";

export interface SearchResult {
  id?: string;
  title: string;
  url: string;
  content: string;
  imageUrl?: string;
  thumbnailUrl?: string;
  source?: string;
  provider?: string;
  providerId?: string;
  attribution?: string;
  photographer?: string;
  license?: string;
  licenseUrl?: string;
  publishedDate?: string;
  width?: number;
  height?: number;
  mimeType?: string;
  perceptualHash?: string;
  score?: number;
  scoreBreakdown?: VisionImageResult["scoreBreakdown"];
  rankDebug?: VisionImageResult["rankDebug"];
}

export interface SearchResponse {
  query: string;
  kind: SearchKind;
  provider: string;
  answer?: string;
  searchId?: string;
  page?: number;
  hasMore?: boolean;
  savedIds?: string[];
  spec?: ImageQuerySpec;
  providerStats?: VisionProviderStatus[];
  diagnostics?: VisionSearchDiagnostics;
  results: SearchResult[];
  imageResults?: SearchResult[];
  imageQuery?: string;
  imageProvider?: string;
  imageSearchId?: string;
  imageHasMore?: boolean;
  imageSavedIds?: string[];
  imageSpec?: ImageQuerySpec;
  imageProviderStats?: VisionProviderStatus[];
  imageError?: string;
}

function filterRelevantImageResults(results: SearchResult[], query: string): SearchResult[] {
  const anchor = imageSearchAnchor(query);
  if (!anchor) return [];
  const explicitlyWantsNonPhoto = /\b(?:gif|meme|sticker|logo|icon|illustration|clipart|diagram|chart|wallpaper)\b/i.test(query);
  return results
    .map((result, index) => {
      if (!explicitlyWantsNonPhoto && /\b(?:gif|meme|sticker|emoji|clipart|embroidery|cross.?stitch|icon|logo)\b/i.test(result.title)) return null;
      if (result.width && result.height && (Math.max(result.width, result.height) < 600 || Math.min(result.width, result.height) < 320)) return null;
      const titleHasSubject = imageResultMatches(query, { title: result.title, url: "" });
      const sourceHasSubject = imageResultMatches(query, { ...result, title: "" });
      const imageHasAnchor = new Set((result.imageUrl ?? "").toLowerCase().match(/[a-z0-9]+/g) ?? []).has(anchor);
      if (!titleHasSubject && !sourceHasSubject) return null;
      const resolutionScore = result.width && result.height ? Math.min(4, Math.floor(Math.min(result.width, result.height) / 500)) : 0;
      return { result, index, score: (titleHasSubject ? 4 : 0) + (sourceHasSubject ? 2 : 0) + (imageHasAnchor ? 1 : 0) + resolutionScore };
    })
    .filter((entry): entry is { result: SearchResult; index: number; score: number } => entry !== null)
    .sort((a, b) => b.score - a.score || (b.result.width ?? 0) * (b.result.height ?? 0) - (a.result.width ?? 0) * (a.result.height ?? 0) || a.index - b.index)
    .map((entry) => entry.result);
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function safeHttpUrl(value: unknown): string | undefined {
  const raw = stringValue(value);
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function normalizeResults(data: unknown, kind: SearchKind, limit: number): SearchResult[] {
  if (!data || typeof data !== "object") return [];
  const rawResults = (data as { results?: unknown }).results;
  if (!Array.isArray(rawResults)) return [];
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const item of rawResults) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    const url = safeHttpUrl(raw.url ?? raw.link ?? raw.source_url);
    const imageUrl = safeHttpUrl(raw.img_src ?? raw.image_url ?? raw.image ?? raw.thumbnail_src);
    const thumbnailUrl = safeHttpUrl(raw.thumbnail ?? raw.thumbnail_url ?? raw.thumbnail_src) ?? imageUrl;
    if (kind === "images" && !imageUrl) continue;
    if (!url && !imageUrl) continue;
    const unique = kind === "images" ? imageUrl! : url!;
    if (seen.has(unique)) continue;
    seen.add(unique);
    results.push({
      title: stringValue(raw.title) || (kind === "images" ? "Image result" : unique),
      url: url ?? imageUrl!,
      content: stringValue(raw.content ?? raw.snippet ?? raw.description),
      ...(imageUrl ? { imageUrl } : {}),
      ...(thumbnailUrl ? { thumbnailUrl } : {}),
      ...(stringValue(raw.engine ?? raw.source) ? { source: stringValue(raw.engine ?? raw.source) } : {}),
      ...(stringValue(raw.publishedDate ?? raw.published_date) ? { publishedDate: stringValue(raw.publishedDate ?? raw.published_date) } : {}),
      ...(typeof raw.width === "number" ? { width: raw.width } : {}),
      ...(typeof raw.height === "number" ? { height: raw.height } : {}),
    });
    if (results.length >= limit) break;
  }
  return results;
}

function addSearchPath(base: string) {
  const url = new URL(base);
  if (!url.pathname.endsWith("/search")) url.pathname = `${url.pathname.replace(/\/$/, "")}/search`;
  return url;
}

export async function searchForUser(
  userId: number,
  query: string,
  kind: SearchKind = "web",
  resultLimit?: number,
  visionOptions?: VisionSearchOptions,
): Promise<SearchResponse> {
  const normalizedQuery = query.trim().slice(0, 500);
  if (!normalizedQuery) throw new Error("Enter a search query.");
  const result = await getSettings(userId);
  if (!result.ok || !result.settings) throw new Error("Could not load search settings.");
  const settings = result.settings;
  const limit = Math.max(1, Math.min(90, Math.round(resultLimit ?? settings.searchMaxResults ?? 12)));
  const configuredKey = settings.searchApiKey?.trim() || settings.apiKey?.trim() || "";
  if (settings.searchProvider === "custom" && configuredKey && !/^[\x21-\x7e]+$/.test(configuredKey)) {
    throw new Error("The search API key contains unsupported characters. Re-enter it in Settings.");
  }

  if (kind === "images") {
    const queryWithCount = resultLimit ? `${normalizedQuery} (${limit} images)` : normalizedQuery;
    const gallery = await searchVisionGallery({
      userId,
      request: resultLimit && !/\b\d+\s+(?:images?|photos?|pictures?|pics?)\b/i.test(normalizedQuery)
        ? `${normalizedQuery} ${limit} images`
        : queryWithCount,
      conversationId: visionOptions?.conversationId,
      settings: {
        searchProvider: settings.searchProvider,
        searchApiUrl: settings.searchApiUrl,
        searchApiKey: configuredKey,
      },
      options: visionOptions,
    });
    const session = gallery.session;
    return {
      query: session.query,
      kind: "images",
      provider: session.provider || "Hina Vision",
      searchId: session.id,
      page: session.page,
      hasMore: session.hasMore,
      savedIds: gallery.savedIds,
      spec: session.spec,
      providerStats: session.diagnostics?.providers,
      diagnostics: session.diagnostics,
      results: gallery.pageResults,
    };
  }

  let data: Record<string, unknown>;
  let provider = "Multi-engine web search";
  if (settings.searchProvider === "custom") {
    if (!settings.searchApiUrl?.trim()) throw new Error("Add a search endpoint in Settings.");
    const endpoint = addSearchPath(settings.searchApiUrl.trim()).toString();
    const response = await fetchProviderWithRetry(() => fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(configuredKey ? { Authorization: `Bearer ${configuredKey}` } : {}) },
      body: JSON.stringify({ query: normalizedQuery, max_results: limit, topic: "general", kind, include_images: false, include_answer: true }),
      signal: AbortSignal.timeout(20000),
      cache: "no-store",
    }), { maxWaitMs: 90_000 });
    if (!response.ok) throw new Error(`Custom search returned ${response.status}. ${(await response.text()).slice(0, 300)}`);
    data = (await response.json()) as Record<string, unknown>;
    provider = "Custom search";
  } else {
    const raw = await runSkillFunction("live", "web", "search_text", {
      query: normalizedQuery.slice(0, 256),
      max_results: limit,
      safesearch: "moderate",
      backend: "all",
    });
    const bridge = JSON.parse(raw) as Record<string, unknown>;
    if (bridge.ok !== true) throw new Error(typeof bridge.error === "string" ? bridge.error : "The DDG skill bridge could not run the search function.");
    if (!bridge.result || typeof bridge.result !== "object") throw new Error("The DDG search skill returned an empty result.");
    data = bridge.result as Record<string, unknown>;
    if (data.ok === false) throw new Error(typeof data.error === "string" ? data.error : "The DDG search skill failed.");
  }

  return {
    query: normalizedQuery,
    kind,
    provider: stringValue(data.provider) || provider,
    answer: stringValue(data.answer) || undefined,
    results: normalizeResults(data, kind, limit),
  };
}

export async function searchWebWithImages(
  userId: number,
  query: string,
  events?: { onWebResults?: (results: SearchResponse) => void; onImageSearch?: () => void },
  imageLimit?: number,
  imageQuery = query,
  visionOptions?: VisionSearchOptions,
): Promise<SearchResponse> {
  const web = await searchForUser(userId, query, "web");
  events?.onWebResults?.(web);
  events?.onImageSearch?.();
  try {
    const images = await searchForUser(userId, imageQuery, "images", imageLimit ?? requestedImageCount(imageQuery) ?? 8, visionOptions);
    return {
      ...web,
      imageResults: images.results,
      imageProvider: images.provider,
      imageQuery: images.query,
      imageSearchId: images.searchId,
      imageHasMore: images.hasMore,
      imageSavedIds: images.savedIds,
      imageSpec: images.spec,
      imageProviderStats: images.providerStats,
    };
  } catch (error) {
    const embeddedImages = filterRelevantImageResults(web.results.filter((item) => item.imageUrl || item.thumbnailUrl), imageQuery).slice(0, imageLimit ?? requestedImageCount(imageQuery) ?? 6);
    return {
      ...web,
      imageResults: embeddedImages,
      imageProvider: web.provider,
      imageQuery,
      ...(embeddedImages.length < 4 ? { imageError: error instanceof Error ? error.message : "Image search is unavailable." } : {}),
    };
  }
}

export function requestedImageCount(query: string): number | undefined {
  const range = query.match(/\b(\d{1,3})\s*(?:-|to)\s*(\d{1,3})\s+images?\b/i);
  if (range) return Math.min(90, Math.max(Number(range[1]), Number(range[2])));
  const single = query.match(/\b(\d{1,3})\s+images?\b/i);
  return single ? Math.min(90, Number(single[1])) : undefined;
}
