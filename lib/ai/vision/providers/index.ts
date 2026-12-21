import type { ImageQuerySpec, VisionImageResult, VisionProviderStatus } from "../types";
import type { ImageSearchProvider, MultiProviderSearchResult } from "./types";
import { bingImageProvider } from "./bing";
import { createCustomImageProvider } from "./custom";
import { ddgsImageProvider } from "./ddgs";
import { googleImageProvider } from "./google";
import { pexelsImageProvider } from "./pexels";
import { unsplashImageProvider } from "./unsplash";
import { wikimediaImageProvider } from "./wikimedia";
import { normalizeImageUrl } from "../deduplication";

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
  if (googleImageProvider.isConfigured()) providers.push(googleImageProvider);
  if (unsplashImageProvider.isConfigured()) providers.push(unsplashImageProvider);
  if (pexelsImageProvider.isConfigured()) providers.push(pexelsImageProvider);
  if (wikimediaImageProvider.isConfigured()) providers.push(wikimediaImageProvider);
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
  const queries = options.queries.slice(0, 3);
  if (!providers.length || !queries.length) {
    return { results: [], statuses: [], noCache: false };
  }

  const results: VisionImageResult[] = [];
  const statusMap = new Map<string, VisionProviderStatus>();
  let noCache = false;
  const seenImageUrls = new Set((options.excludeImageUrls ?? []).map(normalizeImageUrl));

  const runProviderQueries = async (provider: ImageSearchProvider, providerQueries: string[]) => {
    const settled = await Promise.allSettled(providerQueries.map(async (query) => {
      const started = Date.now();
      const response = await provider.search({
        query,
        spec: options.spec,
        limit: options.limitPerProvider,
        page: options.page ?? 1,
      });
      return { durationMs: Date.now() - started, response };
    }));

    let count = 0;
    let durationMs = 0;
    let providerName = provider.name;
    let error: string | undefined;
    for (const outcome of settled) {
      if (outcome.status === "fulfilled") {
        const { response } = outcome.value;
        durationMs = Math.max(durationMs, outcome.value.durationMs);
        providerName = response.provider || providerName;
        if (provider.noCache || response.noCache) noCache = true;
        for (const result of response.results) {
          const key = normalizeImageUrl(result.imageUrl);
          if (!key || seenImageUrls.has(key)) continue;
          seenImageUrls.add(key);
          results.push(result);
          count++;
        }
      } else {
        error = outcome.reason instanceof Error ? outcome.reason.message : "Provider failed";
      }
    }
    statusMap.set(provider.id, {
      id: provider.id,
      name: providerName,
      configured: true,
      ok: count > 0 || !error,
      count,
      durationMs,
      ...(count === 0 && error ? { error } : {}),
    });
    return count;
  };

  const shortSubjectQuery = (options.spec.subject || queries[0] || "")
    .replace(/\b(?:high resolution|high quality|editorial|photography|magazine|portrait|fashion|hd|4k|uhd|official|wallpaper|photo|photos|picture|pictures|image|images)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 5)
    .join(" ");

  const compactQueries = [...new Set([
    ...queries.map((q) => q.split(/\s+/).slice(0, 6).join(" ")),
    ...(shortSubjectQuery ? [shortSubjectQuery] : []),
  ].filter(Boolean))];

  const primary = providers[0];
  let totalCount = await runProviderQueries(primary, compactQueries.slice(0, 2));
  const fallbackTarget = Math.max(8, Math.ceil(options.limitPerProvider * 0.6));

  // If bloated query returned 0 or too few, retry the crisp short subject query on primary
  if (totalCount < 4 && shortSubjectQuery && !compactQueries.slice(0, 2).includes(shortSubjectQuery)) {
    totalCount += await runProviderQueries(primary, [shortSubjectQuery]);
  }

  // Try alternate provider with the clean short query when primary is still thin
  if (totalCount < fallbackTarget && providers[1]) {
    await runProviderQueries(providers[1], [shortSubjectQuery || compactQueries[0]]);
  }

  const statuses = [...statusMap.values()];
  return { results, statuses, noCache };
}
