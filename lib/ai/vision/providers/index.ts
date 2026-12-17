import type { ImageQuerySpec, VisionImageResult, VisionProviderStatus } from "../types";
import type { ImageSearchProvider, MultiProviderSearchResult } from "./types";
import { bingImageProvider } from "./bing";
import { createCustomImageProvider } from "./custom";
import { ddgsImageProvider } from "./ddgs";
import { googleImageProvider } from "./google";
import { pexelsImageProvider } from "./pexels";
import { unsplashImageProvider } from "./unsplash";
import { wikimediaImageProvider } from "./wikimedia";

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
  return providers;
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
}): Promise<MultiProviderSearchResult> {
  const providers = availableImageProviders(options.settings, options.providers);
  const queries = options.queries.slice(0, 3);
  if (!providers.length || !queries.length) {
    return { results: [], statuses: [], noCache: false };
  }

  // Run primary query across all providers, plus secondary query on fast/primary providers.
  const tasks: Array<{ provider: ImageSearchProvider; query: string }> = [];
  for (const provider of providers) {
    tasks.push({ provider, query: queries[0] });
    // Avoid fanning out Wikimedia/Google CSE with extra queries unless needed, to protect rate limits/quotas.
    if (queries[1] && !["google", "wikimedia"].includes(provider.id)) {
      tasks.push({ provider, query: queries[1] });
    }
  }

  const settled = await Promise.allSettled(
    tasks.map(async ({ provider, query }) => {
      const started = Date.now();
      const response = await provider.search({
        query,
        spec: options.spec,
        limit: options.limitPerProvider,
        page: options.page ?? 1,
      });
      return {
        provider,
        durationMs: Date.now() - started,
        response,
      };
    }),
  );

  const results: VisionImageResult[] = [];
  const statusMap = new Map<string, VisionProviderStatus>();
  let noCache = false;

  for (let i = 0; i < settled.length; i++) {
    const outcome = settled[i];
    const { provider } = tasks[i];
    const existing = statusMap.get(provider.id);

    if (outcome.status === "fulfilled") {
      const { durationMs, response } = outcome.value;
      if (provider.noCache || response.noCache) noCache = true;
      results.push(...response.results);
      statusMap.set(provider.id, {
        id: provider.id,
        name: response.provider || provider.name,
        configured: true,
        ok: true,
        count: (existing?.count ?? 0) + response.results.length,
        durationMs: Math.max(existing?.durationMs ?? 0, durationMs),
      });
    } else {
      const reason = outcome.reason instanceof Error ? outcome.reason.message : "Provider failed";
      if (!existing || !existing.ok) {
        statusMap.set(provider.id, {
          id: provider.id,
          name: provider.name,
          configured: true,
          ok: false,
          count: existing?.count ?? 0,
          durationMs: existing?.durationMs ?? 0,
          error: reason,
        });
      }
    }
  }

  const statuses = [...statusMap.values()];
  return { results, statuses, noCache };
}
