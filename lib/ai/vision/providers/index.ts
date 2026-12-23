import type { ImageQuerySpec, VisionImageResult, VisionProviderStatus } from "../types";
import type { ImageSearchProvider, MultiProviderSearchResult } from "./types";
import { bingImageProvider } from "./bing";
import { bingDirectImageProvider } from "./bing-direct";
import { createCustomImageProvider } from "./custom";
import { ddgsImageProvider } from "./ddgs";
import { googleImageProvider } from "./google";
import { pexelsImageProvider } from "./pexels";
import { unsplashImageProvider } from "./unsplash";
import { wikimediaImageProvider } from "./wikimedia";
import { openverseImageProvider } from "./openverse";
import { alphacodersImageProvider } from "./alphacoders";
import { scrapeImagesFromWebPages } from "./web-scrape";
import { normalizeImageUrl } from "../deduplication";

const PER_PROVIDER_TIMEOUT_MS = 4500;

export function availableImageProviders(
  settings: { searchProvider?: string; searchApiUrl?: string; searchApiKey?: string } = {},
  overrideProviders?: ImageSearchProvider[],
): ImageSearchProvider[] {
  if (overrideProviders?.length) return overrideProviders;

  const providers: ImageSearchProvider[] = [];
  if (settings.searchProvider === "custom" && settings.searchApiUrl?.trim()) {
    providers.push(createCustomImageProvider(settings.searchApiUrl.trim(), settings.searchApiKey?.trim() ?? ""));
  }
  if (bingImageProvider.isConfigured()) providers.push(bingImageProvider);
  if (bingDirectImageProvider.isConfigured()) providers.push(bingDirectImageProvider);
  if (googleImageProvider.isConfigured()) providers.push(googleImageProvider);
  if (unsplashImageProvider.isConfigured()) providers.push(unsplashImageProvider);
  if (pexelsImageProvider.isConfigured()) providers.push(pexelsImageProvider);
  if (wikimediaImageProvider.isConfigured()) providers.push(wikimediaImageProvider);
  if (openverseImageProvider.isConfigured()) providers.push(openverseImageProvider);
  if (alphacodersImageProvider.isConfigured()) providers.push(alphacodersImageProvider);
  if (ddgsImageProvider.isConfigured()) providers.push(ddgsImageProvider);
  const preferredId = settings.searchProvider === "custom" ? "custom" : "ddgs";
  const preferredIndex = providers.findIndex((provider) => provider.id === preferredId);
  if (preferredIndex <= 0) return providers;
  const [preferred] = providers.splice(preferredIndex, 1);
  return [preferred, ...providers];
}

export function allRegisteredProviders(): Array<{ id: string; name: string; configured: boolean; envVars: string[] }> {
  return [
    { id: "bing", name: "Bing Image Search API", configured: bingImageProvider.isConfigured(), envVars: ["BING_IMAGE_SEARCH_API_KEY", "BING_IMAGE_SEARCH_ENDPOINT"] },
    { id: "google", name: "Google Programmable Search", configured: googleImageProvider.isConfigured(), envVars: ["GOOGLE_CSE_API_KEY", "GOOGLE_CSE_CX"] },
    { id: "unsplash", name: "Unsplash API", configured: unsplashImageProvider.isConfigured(), envVars: ["UNSPLASH_ACCESS_KEY"] },
    { id: "pexels", name: "Pexels API", configured: pexelsImageProvider.isConfigured(), envVars: ["PEXELS_API_KEY"] },
    { id: "wikimedia", name: "Wikimedia Commons API", configured: wikimediaImageProvider.isConfigured(), envVars: ["WIKIMEDIA_USER_AGENT"] },
    { id: "ddgs", name: "DuckDuckGo / Bing Web Images", configured: ddgsImageProvider.isConfigured(), envVars: [] },
  ];
}

function buildCompactQuery(query: string): string | null {
  const cleaned = query
    .replace(/\b(?:high\s*resolution|high\s*res|hd|uhd|4k|8k|wall?a?p+e?r?s?|walpapers?|backgrounds?|desktop|lockscreen|aesthetic|photography|photoshoot|editorial|magazine|outfits?|clothes|fashion|style|looks?|red\s*carpet|images?|photos?|pictures?|pics?)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const words = cleaned.split(" ").filter(Boolean);
  if (!words.length) return null;
  const short = words.slice(0, 3).join(" ");
  return short.toLowerCase() === query.trim().toLowerCase() ? null : short;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function resolutionArea(item: VisionImageResult): number {
  return (item.width ?? 0) * (item.height ?? 0);
}

export async function searchAcrossProviders(options: {
  queries: string[];
  spec: ImageQuerySpec;
  limitPerProvider: number;
  page?: number;
  settings?: { searchProvider?: string; searchApiUrl?: string; searchApiKey?: string };
  providers?: ImageSearchProvider[];
  excludeImageUrls?: string[];
}): Promise<MultiProviderSearchResult> {
  const providers = availableImageProviders(options.settings, options.providers);
  const rawQueries = options.queries.map((q) => q.trim()).filter(Boolean);
  if (!providers.length || !rawQueries.length) {
    return { results: [], statuses: [], noCache: false };
  }

  // Always include a crisp 2-3 word fallback alongside the main query so long prompts never return 0
  const querySet = new Set<string>(rawQueries.slice(0, 2));
  const compact = buildCompactQuery(rawQueries[0]);
  if (compact) querySet.add(compact);
  const queries = [...querySet].slice(0, 3);

  const mergedByUrl = new Map<string, VisionImageResult>();
  const excludedUrls = new Set((options.excludeImageUrls ?? []).map(normalizeImageUrl));
  const statuses: VisionProviderStatus[] = [];
  let noCache = false;

  const wantsWallpaperOrArt = /\b(?:wall?a?p+a?p+e?r|4k|uhd|artwork|anime|gaming)\b/i.test(
    `${options.spec.rawRequest ?? ""} ${options.spec.category} ${options.spec.style.join(" ")}`,
  );
  const isFallbackProvider = (id: string) => id === "openverse" || (id === "alphacoders" && !wantsWallpaperOrArt);
  const primaryProviders = providers.filter((p) => !isFallbackProvider(p.id));
  const fallbackProviders = providers.filter((p) => p.id === "openverse");

  const runProvider = async (provider: ImageSearchProvider) => {
    const started = Date.now();
    const usePinterest =
      options.spec.category === "lifestyle" ||
      options.spec.category === "editorial" ||
      options.spec.category === "photoshoot" ||
      options.spec.style.length > 0;
    const pinterestQuery = `site:pinterest.com ${compact || rawQueries[0]}`.slice(0, 180);
    const targetQueries =
      provider.id === "wikimedia" && compact
        ? [compact]
        : provider.id === "bing-direct" && usePinterest
          ? [...new Set([...queries.slice(0, 2), pinterestQuery])]
          : queries.slice(0, 2);

    const settled = await Promise.allSettled(
      targetQueries.map((query) =>
        withTimeout(
          provider.search({
            query,
            spec: options.spec,
            limit: options.limitPerProvider,
            page: options.page ?? 1,
          }),
          PER_PROVIDER_TIMEOUT_MS,
          provider.name,
        ),
      ),
    );

    let count = 0;
    let providerName = provider.name;
    let error: string | undefined;

    for (const outcome of settled) {
      if (outcome.status === "fulfilled") {
        const response = outcome.value;
        providerName = response.provider || providerName;
        if (provider.noCache || response.noCache) noCache = true;
        for (const result of response.results) {
          const key = normalizeImageUrl(result.imageUrl);
          if (!key || excludedUrls.has(key)) continue;
          const existing = mergedByUrl.get(key);
          // Keep the higher-resolution duplicate when two providers return the same URL
          if (!existing || resolutionArea(result) > resolutionArea(existing)) {
            mergedByUrl.set(key, result);
          }
          count++;
        }
      } else {
        error = outcome.reason instanceof Error ? outcome.reason.message : "Provider failed";
      }
    }

    statuses.push({
      id: provider.id,
      name: providerName,
      configured: true,
      ok: count > 0 || !error,
      count,
      durationMs: Date.now() - started,
      ...(count === 0 && error ? { error } : {}),
    });
  };

  // Fan out across primary fast/accurate providers concurrently
  await Promise.allSettled((primaryProviders.length ? primaryProviders : providers).map(runProvider));

  // Only try fallback providers (Openverse / web-scrape) if primary providers came back thin (< 2)
  if (mergedByUrl.size < 2 && fallbackProviders.length) {
    await Promise.allSettled(fallbackProviders.map(runProvider));
  }

  // Stage 2: If still empty (< 2), scrape top web pages for og:image / content images
  if (mergedByUrl.size < 2) {
    const started = Date.now();
    try {
      const scraped = await scrapeImagesFromWebPages(compact || rawQueries[0], options.limitPerProvider);
      let added = 0;
      for (const item of scraped) {
        const key = normalizeImageUrl(item.imageUrl);
        if (!key || excludedUrls.has(key) || mergedByUrl.has(key)) continue;
        mergedByUrl.set(key, item);
        added++;
      }
      statuses.push({
        id: "web-scrape",
        name: "Web Page Image Extractor",
        configured: true,
        ok: added > 0,
        count: added,
        durationMs: Date.now() - started,
      });
    } catch (err) {
      statuses.push({
        id: "web-scrape",
        name: "Web Page Image Extractor",
        configured: true,
        ok: false,
        count: 0,
        durationMs: Date.now() - started,
        error: err instanceof Error ? err.message : "Web scrape failed",
      });
    }
  }

  const results = [...mergedByUrl.values()];
  return { results, statuses, noCache };
}
