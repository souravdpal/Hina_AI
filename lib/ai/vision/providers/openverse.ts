import { cleanMetadataText, safeImageUrl } from "./normalize";
import { stableImageResultId } from "../query_understanding";
import type { ImageSearchProvider } from "./types";
import type { VisionImageResult } from "../types";

export const openverseImageProvider: ImageSearchProvider = {
  id: "openverse",
  name: "Openverse",
  requiresCredentials: false,
  isConfigured() {
    return process.env.HINA_DISABLE_OPENVERSE !== "1";
  },
  async search({ query, limit, page = 1 }) {
    const pageSize = Math.max(1, Math.min(20, limit));
    const params = new URLSearchParams({
      q: query.slice(0, 180),
      page_size: String(pageSize),
      page: String(Math.max(1, page)),
      mature: "false",
    });

    const response = await fetch(`https://api.openverse.org/v1/images/?${params.toString()}`, {
      headers: {
        Accept: "application/json",
        "User-Agent": "HinaVision/1.0 (+https://localhost)",
      },
      signal: AbortSignal.timeout(7000),
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(`Openverse returned HTTP ${response.status}`);
    }

    const data = (await response.json()) as {
      results?: Array<{
        title?: string;
        url?: string;
        thumbnail?: string;
        foreign_landing_url?: string;
        source?: string;
        creator?: string;
        license?: string;
        license_url?: string;
        width?: number;
        height?: number;
      }>;
    };

    const results: VisionImageResult[] = [];
    for (const item of data.results ?? []) {
      const imageUrl = safeImageUrl(item.url);
      if (!imageUrl) continue;
      const thumbnailUrl = safeImageUrl(item.thumbnail);
      const sourceUrl = safeImageUrl(item.foreign_landing_url) || imageUrl;
      const title = cleanMetadataText(item.title, 260) || "Openverse image";
      const width = typeof item.width === "number" && item.width > 0 ? item.width : undefined;
      const height = typeof item.height === "number" && item.height > 0 ? item.height : undefined;

      results.push({
        id: stableImageResultId(imageUrl, sourceUrl),
        title,
        url: sourceUrl,
        content: item.source ? `Source: ${item.source}` : "",
        imageUrl,
        ...(thumbnailUrl && thumbnailUrl !== imageUrl ? { thumbnailUrl } : {}),
        source: item.source || "openverse.org",
        provider: "Openverse",
        providerId: "openverse",
        ...(item.creator ? { photographer: item.creator, attribution: `${item.creator} via Openverse` } : { attribution: "Openverse" }),
        ...(item.license ? { license: item.license } : {}),
        ...(item.license_url ? { licenseUrl: item.license_url } : {}),
        ...(width ? { width } : {}),
        ...(height ? { height } : {}),
      });
    }

    return { provider: "Openverse", results };
  },
};
