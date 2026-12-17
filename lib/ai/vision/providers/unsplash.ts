import { fetchWithRetry } from "./retry";
import { cleanMetadataText, safeImageUrl } from "./normalize";
import { stableImageResultId } from "../query_understanding";
import type { ImageSearchProvider } from "./types";
import type { VisionImageResult } from "../types";

export const unsplashImageProvider: ImageSearchProvider = {
  id: "unsplash",
  name: "Unsplash API",
  requiresCredentials: true,
  noCache: true,
  isConfigured() {
    return Boolean(process.env.UNSPLASH_ACCESS_KEY?.trim());
  },
  async search({ query, spec, limit, page = 1 }) {
    const accessKey = process.env.UNSPLASH_ACCESS_KEY?.trim();
    if (!accessKey) throw new Error("UNSPLASH_ACCESS_KEY is not configured.");

    const perPage = Math.max(1, Math.min(30, limit));
    const params = new URLSearchParams({
      query: query.slice(0, 200),
      page: String(Math.max(1, page)),
      per_page: String(perPage),
      content_filter: "high",
    });
    if (spec.orientation === "tall") params.set("orientation", "portrait");
    else if (spec.orientation === "wide") params.set("orientation", "landscape");
    else if (spec.orientation === "square") params.set("orientation", "squarish");

    const response = await fetchWithRetry(`https://api.unsplash.com/search/photos?${params.toString()}`, {
      headers: {
        Authorization: `Client-ID ${accessKey}`,
        "Accept-Version": "v1",
        Accept: "application/json",
      },
    });
    if (!response.ok) {
      throw new Error(`Unsplash API returned HTTP ${response.status}.`);
    }

    const data = (await response.json()) as { results?: Array<Record<string, unknown>> };
    const results: VisionImageResult[] = [];
    for (const item of data.results ?? []) {
      const urls = (item.urls && typeof item.urls === "object" ? item.urls : {}) as Record<string, unknown>;
      const links = (item.links && typeof item.links === "object" ? item.links : {}) as Record<string, unknown>;
      const user = (item.user && typeof item.user === "object" ? item.user : {}) as Record<string, unknown>;

      const imageUrl = safeImageUrl(urls.full ?? urls.regular ?? urls.raw);
      if (!imageUrl) continue;
      const thumbnailUrl = safeImageUrl(urls.small ?? urls.thumb);
      const sourceUrl = safeImageUrl(links.html) || imageUrl;
      const photographer = cleanMetadataText(user.name ?? user.username, 140);
      const width = Number.isFinite(Number(item.width)) ? Number(item.width) : undefined;
      const height = Number.isFinite(Number(item.height)) ? Number(item.height) : undefined;
      const title = cleanMetadataText(item.alt_description ?? item.description, 300) || (photographer ? `Photo by ${photographer}` : "Unsplash photo");

      results.push({
        id: typeof item.id === "string" ? `unsplash-${item.id}` : stableImageResultId(imageUrl, sourceUrl),
        title,
        url: sourceUrl,
        content: cleanMetadataText(item.description ?? item.alt_description, 500),
        imageUrl,
        ...(thumbnailUrl && thumbnailUrl !== imageUrl ? { thumbnailUrl } : {}),
        source: "unsplash.com",
        provider: "Unsplash",
        providerId: "unsplash",
        ...(photographer ? { photographer, attribution: `Photo by ${photographer} on Unsplash` } : { attribution: "Unsplash" }),
        license: "Unsplash License",
        licenseUrl: "https://unsplash.com/license",
        ...(typeof item.created_at === "string" ? { publishedDate: item.created_at.slice(0, 40) } : {}),
        ...(width && width > 0 ? { width } : {}),
        ...(height && height > 0 ? { height } : {}),
      });
    }
    return { provider: "Unsplash", results, noCache: true };
  },
};
