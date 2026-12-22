import { cleanMetadataText, safeImageUrl } from "./normalize";
import { stableImageResultId } from "../query_understanding";
import type { ImageSearchProvider } from "./types";
import type { VisionImageResult } from "../types";

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&quot;/g, '"')
    .replace(/&#34;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&#38;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function upgradePinimgUrl(url: string): string {
  // Upgrade low-res Pinterest CDN thumbnails (/236x/, /474x/, /564x/) to crisp 736x
  return url.replace(/(https?:\/\/i\.pinimg\.com\/)(?:236x|474x|564x)(\/)/i, "$1736x$2");
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "bing.com";
  }
}

export const bingDirectImageProvider: ImageSearchProvider = {
  id: "bing-direct",
  name: "Bing Direct Web Images",
  requiresCredentials: false,
  isConfigured() {
    return process.env.HINA_DISABLE_BING_DIRECT !== "1";
  },
  async search({ query, limit, page = 1 }) {
    const count = Math.max(1, Math.min(35, limit + 10));
    const first = Math.max(1, (page - 1) * count + 1);
    const params = new URLSearchParams({
      q: query.slice(0, 200),
      async: "1",
      first: String(first),
      count: String(count),
      adlt: "moderate",
    });

    const response = await fetch(`https://www.bing.com/images/async?${params.toString()}`, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        Referer: "https://www.bing.com/",
      },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(`Bing direct returned HTTP ${response.status}`);
    }

    const html = await response.text();
    const results: VisionImageResult[] = [];
    const seen = new Set<string>();
    const metaRe = /\bm="([^"]+)"/g;
    let match: RegExpExecArray | null;

    while ((match = metaRe.exec(html)) !== null && results.length < count) {
      try {
        const meta = JSON.parse(decodeHtmlEntities(match[1])) as {
          murl?: string;
          turl?: string;
          purl?: string;
          t?: string;
          desc?: string;
        };
        const rawImageUrl = safeImageUrl(meta.murl);
        const imageUrl = rawImageUrl ? upgradePinimgUrl(rawImageUrl) : undefined;
        if (!imageUrl || seen.has(imageUrl)) continue;
        seen.add(imageUrl);

        const thumbnailUrl = safeImageUrl(meta.turl);
        const sourceUrl = safeImageUrl(meta.purl) || imageUrl;
        const title = cleanMetadataText(meta.t || meta.desc, 260) || "Web image";

        results.push({
          id: stableImageResultId(imageUrl, sourceUrl),
          title,
          url: sourceUrl,
          content: cleanMetadataText(meta.desc, 300),
          imageUrl,
          ...(thumbnailUrl && thumbnailUrl !== imageUrl ? { thumbnailUrl } : {}),
          source: hostnameOf(sourceUrl),
          provider: "Bing Web Images",
          providerId: "bing-direct",
        });
      } catch {
        // Skip malformed metadata block
      }
    }

    return { provider: "Bing Web Images", results };
  },
};
