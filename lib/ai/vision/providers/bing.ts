import { fetchWithRetry } from "./retry";
import { cleanMetadataText, safeImageUrl } from "./normalize";
import { stableImageResultId } from "../query_understanding";
import type { ImageSearchProvider } from "./types";
import type { VisionImageResult } from "../types";

export const bingImageProvider: ImageSearchProvider = {
  id: "bing",
  name: "Bing Image Search API",
  requiresCredentials: true,
  isConfigured() {
    return Boolean(process.env.BING_IMAGE_SEARCH_API_KEY?.trim());
  },
  async search({ query, spec, limit, page = 1 }) {
    const apiKey = process.env.BING_IMAGE_SEARCH_API_KEY?.trim();
    if (!apiKey) throw new Error("BING_IMAGE_SEARCH_API_KEY is not configured.");

    const endpoint = (process.env.BING_IMAGE_SEARCH_ENDPOINT?.trim() || "https://api.bing.microsoft.com/v7.0/images/search").replace(/\/$/, "");
    const count = Math.max(1, Math.min(50, limit));
    const offset = Math.max(0, (page - 1) * count);
    const params = new URLSearchParams({
      q: query.slice(0, 256),
      count: String(count),
      offset: String(offset),
      safeSearch: "Moderate",
      imageType: "Photo",
      minWidth: String(spec.minimumWidth),
      minHeight: String(spec.minimumHeight),
    });
    if (spec.orientation === "tall") params.set("aspect", "Tall");
    else if (spec.orientation === "wide") params.set("aspect", "Wide");
    else if (spec.orientation === "square") params.set("aspect", "Square");

    const response = await fetchWithRetry(`${endpoint}?${params.toString()}`, {
      headers: { "Ocp-Apim-Subscription-Key": apiKey, Accept: "application/json" },
    });
    if (!response.ok) {
      throw new Error(`Bing Image Search returned HTTP ${response.status}.`);
    }
    const data = (await response.json()) as { value?: Array<Record<string, unknown>> };
    const results: VisionImageResult[] = [];
    for (const item of data.value ?? []) {
      const imageUrl = safeImageUrl(item.contentUrl);
      if (!imageUrl) continue;
      const sourceUrl = safeImageUrl(item.hostPageUrl) || imageUrl;
      const thumbnailUrl = safeImageUrl(item.thumbnailUrl);
      const width = Number.isFinite(Number(item.width)) ? Number(item.width) : undefined;
      const height = Number.isFinite(Number(item.height)) ? Number(item.height) : undefined;
      let hostSource = cleanMetadataText(item.hostPageDisplayUrl, 120);
      if (!hostSource) {
        try { hostSource = new URL(sourceUrl).hostname; } catch { /* ignore */ }
      }
      results.push({
        id: stableImageResultId(imageUrl, sourceUrl),
        title: cleanMetadataText(item.name, 300) || "Image result",
        url: sourceUrl,
        content: cleanMetadataText(item.accentColor ? "" : "", 400),
        imageUrl,
        ...(thumbnailUrl && thumbnailUrl !== imageUrl ? { thumbnailUrl } : {}),
        ...(hostSource ? { source: hostSource } : {}),
        provider: "Bing Image Search",
        providerId: "bing",
        ...(typeof item.datePublished === "string" ? { publishedDate: item.datePublished.slice(0, 40) } : {}),
        ...(width && width > 0 ? { width } : {}),
        ...(height && height > 0 ? { height } : {}),
        ...(typeof item.encodingFormat === "string" ? { mimeType: `image/${item.encodingFormat.toLowerCase()}` } : {}),
      });
    }
    return { provider: "Bing Image Search", results };
  },
};
