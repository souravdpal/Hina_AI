import { fetchWithRetry } from "./retry";
import { cleanMetadataText, safeImageUrl } from "./normalize";
import { stableImageResultId } from "../query_understanding";
import type { ImageSearchProvider } from "./types";
import type { VisionImageResult } from "../types";

export const pexelsImageProvider: ImageSearchProvider = {
  id: "pexels",
  name: "Pexels API",
  requiresCredentials: true,
  isConfigured() {
    return Boolean(process.env.PEXELS_API_KEY?.trim());
  },
  async search({ query, spec, limit, page = 1 }) {
    const apiKey = process.env.PEXELS_API_KEY?.trim();
    if (!apiKey) throw new Error("PEXELS_API_KEY is not configured.");

    const perPage = Math.max(1, Math.min(40, limit));
    const params = new URLSearchParams({
      query: query.slice(0, 200),
      page: String(Math.max(1, page)),
      per_page: String(perPage),
    });
    if (spec.orientation === "tall") params.set("orientation", "portrait");
    else if (spec.orientation === "wide") params.set("orientation", "landscape");
    else if (spec.orientation === "square") params.set("orientation", "square");

    const response = await fetchWithRetry(`https://api.pexels.com/v1/search?${params.toString()}`, {
      headers: {
        Authorization: apiKey,
        Accept: "application/json",
      },
    });
    if (!response.ok) {
      throw new Error(`Pexels API returned HTTP ${response.status}.`);
    }

    const data = (await response.json()) as { photos?: Array<Record<string, unknown>> };
    const results: VisionImageResult[] = [];
    for (const item of data.photos ?? []) {
      const src = (item.src && typeof item.src === "object" ? item.src : {}) as Record<string, unknown>;
      const imageUrl = safeImageUrl(src.original ?? src.large2x ?? src.large);
      if (!imageUrl) continue;
      const thumbnailUrl = safeImageUrl(src.medium ?? src.small);
      const sourceUrl = safeImageUrl(item.url) || imageUrl;
      const photographer = cleanMetadataText(item.photographer, 140);
      const width = Number.isFinite(Number(item.width)) ? Number(item.width) : undefined;
      const height = Number.isFinite(Number(item.height)) ? Number(item.height) : undefined;
      const title = cleanMetadataText(item.alt, 300) || (photographer ? `Photo by ${photographer}` : "Pexels photo");

      results.push({
        id: typeof item.id === "number" || typeof item.id === "string" ? `pexels-${item.id}` : stableImageResultId(imageUrl, sourceUrl),
        title,
        url: sourceUrl,
        content: cleanMetadataText(item.alt, 500),
        imageUrl,
        ...(thumbnailUrl && thumbnailUrl !== imageUrl ? { thumbnailUrl } : {}),
        source: "pexels.com",
        provider: "Pexels",
        providerId: "pexels",
        ...(photographer ? { photographer, attribution: `Photo by ${photographer} on Pexels` } : { attribution: "Pexels" }),
        license: "Pexels License",
        licenseUrl: "https://www.pexels.com/license/",
        ...(width && width > 0 ? { width } : {}),
        ...(height && height > 0 ? { height } : {}),
      });
    }
    return { provider: "Pexels", results };
  },
};
