import { cleanMetadataText, safeImageUrl } from "./normalize";
import { stableImageResultId } from "../query_understanding";
import type { ImageSearchProvider } from "./types";
import type { VisionImageResult } from "../types";

export const alphacodersImageProvider: ImageSearchProvider = {
  id: "alphacoders",
  name: "AlphaCoders Wallpapers",
  requiresCredentials: false,
  isConfigured() {
    return process.env.HINA_DISABLE_ALPHACODERS !== "1";
  },
  async search({ query, limit }) {
    const params = new URLSearchParams({
      search: query.slice(0, 120),
    });

    const response = await fetch(`https://wall.alphacoders.com/search.php?${params.toString()}`, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: AbortSignal.timeout(7000),
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(`AlphaCoders returned HTTP ${response.status}`);
    }

    const html = await response.text();
    const results: VisionImageResult[] = [];
    const seen = new Set<string>();

    // Match full/thumb images hosted on images*.alphacoders.com
    const imgRe = /<img[^>]+src="(https?:\/\/images\d*\.alphacoders\.com\/[^"]+)"[^>]*alt="([^"]*)"/gi;
    let match: RegExpExecArray | null;

    while ((match = imgRe.exec(html)) !== null && results.length < Math.min(20, limit)) {
      const thumbUrl = safeImageUrl(match[1]);
      if (!thumbUrl) continue;
      // Convert thumbbig-123456.webp/jpg -> try keeping clean high-res URL
      const fullUrl = thumbUrl.replace(/thumb(?:big)?-\d+-/i, "");
      const imageUrl = safeImageUrl(fullUrl) || thumbUrl;
      if (seen.has(imageUrl)) continue;
      seen.add(imageUrl);

      const title = cleanMetadataText(match[2], 220) || `${query} wallpaper`;
      results.push({
        id: stableImageResultId(imageUrl, imageUrl),
        title,
        url: `https://wall.alphacoders.com/search.php?${params.toString()}`,
        content: "AlphaCoders Wallpaper",
        imageUrl,
        ...(thumbUrl !== imageUrl ? { thumbnailUrl: thumbUrl } : {}),
        source: "wall.alphacoders.com",
        provider: "AlphaCoders",
        providerId: "alphacoders",
      });
    }

    return { provider: "AlphaCoders", results };
  },
};
