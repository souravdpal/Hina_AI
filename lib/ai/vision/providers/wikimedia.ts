import { fetchWithRetry } from "./retry";
import { cleanMetadataText, safeImageUrl } from "./normalize";
import { stableImageResultId } from "../query_understanding";
import type { ImageSearchProvider } from "./types";
import type { VisionImageResult } from "../types";

const SUPPORTED_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

export const wikimediaImageProvider: ImageSearchProvider = {
  id: "wikimedia",
  name: "Wikimedia Commons",
  requiresCredentials: false,
  isConfigured() {
    return process.env.HINA_DISABLE_WIKIMEDIA !== "1";
  },
  async search({ query, limit, page = 1 }) {
    const count = Math.max(1, Math.min(30, limit));
    const offset = Math.max(0, (page - 1) * count);
    const params = new URLSearchParams({
      action: "query",
      format: "json",
      generator: "search",
      gsrnamespace: "6",
      gsrsearch: `${query.slice(0, 200)} filetype:bitmap`,
      gsrlimit: String(count),
      gsroffset: String(offset),
      prop: "imageinfo",
      iiprop: "url|size|mime|extmetadata",
      iiurlwidth: "1200",
    });

    const userAgent = process.env.WIKIMEDIA_USER_AGENT?.trim() || "HinaVision/1.0 (https://github.com/hina-assistant; contact@localhost)";
    const response = await fetchWithRetry(`https://commons.wikimedia.org/w/api.php?${params.toString()}`, {
      headers: {
        Accept: "application/json",
        "User-Agent": userAgent,
      },
    });
    if (!response.ok) {
      throw new Error(`Wikimedia Commons returned HTTP ${response.status}.`);
    }

    const data = (await response.json()) as {
      query?: { pages?: Record<string, { title?: string; imageinfo?: Array<Record<string, unknown>> }> };
    };
    const pages = Object.values(data.query?.pages ?? {});
    const results: VisionImageResult[] = [];

    for (const pageItem of pages) {
      const info = pageItem.imageinfo?.[0];
      if (!info) continue;
      const mime = typeof info.mime === "string" ? info.mime.toLowerCase() : "";
      if (mime && !SUPPORTED_MIMES.has(mime)) continue;

      const imageUrl = safeImageUrl(info.url);
      if (!imageUrl) continue;
      const thumbnailUrl = safeImageUrl(info.thumburl);
      const sourceUrl = safeImageUrl(info.descriptionurl) || imageUrl;
      const width = Number.isFinite(Number(info.width)) ? Number(info.width) : undefined;
      const height = Number.isFinite(Number(info.height)) ? Number(info.height) : undefined;
      const byteLength = Number.isFinite(Number(info.size)) ? Number(info.size) : undefined;

      const ext = (info.extmetadata && typeof info.extmetadata === "object"
        ? info.extmetadata
        : {}) as Record<string, { value?: string }>;
      const artist = cleanMetadataText(ext.Artist?.value, 140);
      const license = cleanMetadataText(ext.LicenseShortName?.value, 100);
      const licenseUrl = safeImageUrl(ext.LicenseUrl?.value);
      const description = cleanMetadataText(ext.ImageDescription?.value || ext.ObjectName?.value, 500);
      const cleanTitle = cleanMetadataText(
        (pageItem.title ?? "").replace(/^File:/i, "").replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " "),
        300,
      ) || "Wikimedia Commons image";

      results.push({
        id: stableImageResultId(imageUrl, sourceUrl),
        title: cleanTitle,
        url: sourceUrl,
        content: description,
        imageUrl,
        ...(thumbnailUrl && thumbnailUrl !== imageUrl ? { thumbnailUrl } : {}),
        source: "commons.wikimedia.org",
        provider: "Wikimedia Commons",
        providerId: "wikimedia",
        ...(artist ? { photographer: artist, attribution: `${artist} via Wikimedia Commons` } : { attribution: "Wikimedia Commons" }),
        ...(license ? { license } : {}),
        ...(licenseUrl ? { licenseUrl } : {}),
        ...(mime ? { mimeType: mime } : {}),
        ...(byteLength ? { byteLength } : {}),
        ...(width && width > 0 ? { width } : {}),
        ...(height && height > 0 ? { height } : {}),
      });
    }
    return { provider: "Wikimedia Commons", results };
  },
};
