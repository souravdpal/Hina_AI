import { fetchWithRetry } from "./retry";
import { cleanMetadataText, safeImageUrl } from "./normalize";
import { stableImageResultId } from "../query_understanding";
import type { ImageSearchProvider } from "./types";
import type { VisionImageResult } from "../types";

export const googleImageProvider: ImageSearchProvider = {
  id: "google",
  name: "Google Programmable Search",
  requiresCredentials: true,
  isConfigured() {
    return Boolean(process.env.GOOGLE_CSE_API_KEY?.trim() && process.env.GOOGLE_CSE_CX?.trim());
  },
  async search({ query, spec, limit, page = 1 }) {
    const apiKey = process.env.GOOGLE_CSE_API_KEY?.trim();
    const cx = process.env.GOOGLE_CSE_CX?.trim();
    if (!apiKey || !cx) throw new Error("GOOGLE_CSE_API_KEY and GOOGLE_CSE_CX are required.");

    const num = Math.max(1, Math.min(10, limit));
    const start = Math.max(1, Math.min(91, (page - 1) * num + 1));
    const params = new URLSearchParams({
      key: apiKey,
      cx,
      q: query.slice(0, 256),
      searchType: "image",
      imgType: "photo",
      safe: "active",
      num: String(num),
      start: String(start),
      imgSize: spec.minimumWidth >= 1800 ? "xxlarge" : "large",
    });

    const response = await fetchWithRetry(`https://www.googleapis.com/customsearch/v1?${params.toString()}`, {
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      throw new Error(`Google Programmable Search returned HTTP ${response.status}.`);
    }
    const data = (await response.json()) as { items?: Array<Record<string, unknown>> };
    const results: VisionImageResult[] = [];
    for (const item of data.items ?? []) {
      const imageUrl = safeImageUrl(item.link);
      if (!imageUrl) continue;
      const imageMeta = (item.image && typeof item.image === "object" ? item.image : {}) as Record<string, unknown>;
      const sourceUrl = safeImageUrl(imageMeta.contextLink) || imageUrl;
      const thumbnailUrl = safeImageUrl(imageMeta.thumbnailLink);
      const width = Number.isFinite(Number(imageMeta.width)) ? Number(imageMeta.width) : undefined;
      const height = Number.isFinite(Number(imageMeta.height)) ? Number(imageMeta.height) : undefined;

      results.push({
        id: stableImageResultId(imageUrl, sourceUrl),
        title: cleanMetadataText(item.title, 300) || "Image result",
        url: sourceUrl,
        content: cleanMetadataText(item.snippet, 600),
        imageUrl,
        ...(thumbnailUrl && thumbnailUrl !== imageUrl ? { thumbnailUrl } : {}),
        ...(typeof item.displayLink === "string" ? { source: item.displayLink.slice(0, 160) } : {}),
        provider: "Google Programmable Search",
        providerId: "google",
        ...(width && width > 0 ? { width } : {}),
        ...(height && height > 0 ? { height } : {}),
        ...(typeof item.mime === "string" ? { mimeType: item.mime.slice(0, 80) } : {}),
      });
    }
    return { provider: "Google Programmable Search", results };
  },
};
