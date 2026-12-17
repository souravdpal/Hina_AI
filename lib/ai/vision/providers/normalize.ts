import { stableImageResultId } from "../query_understanding";
import type { VisionImageResult } from "../types";

export function safeImageUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 4096) return "";
  try {
    const url = new URL(value.trim());
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}

export function cleanMetadataText(value: unknown, maxLength = 300) {
  if (typeof value !== "string") return "";
  return value
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function positiveInt(value: unknown): number | undefined {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : undefined;
}

export function normalizeProviderResults(
  data: unknown,
  providerMeta?: { provider?: string; providerId?: string },
): VisionImageResult[] {
  if (!data || typeof data !== "object") return [];
  const outer = data as Record<string, unknown>;
  const rawResults = Array.isArray(outer.results)
    ? outer.results
    : Array.isArray(outer.value)
      ? outer.value
      : Array.isArray(outer.items)
        ? outer.items
        : Array.isArray(outer.photos)
          ? outer.photos
          : [];

  const seen = new Set<string>();
  return rawResults.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const raw = item as Record<string, unknown>;
    const nestedSrc = raw.src && typeof raw.src === "object" ? (raw.src as Record<string, unknown>) : {};
    const nestedUrls = raw.urls && typeof raw.urls === "object" ? (raw.urls as Record<string, unknown>) : {};
    const nestedLinks = raw.links && typeof raw.links === "object" ? (raw.links as Record<string, unknown>) : {};
    const nestedImage = raw.image && typeof raw.image === "object" ? (raw.image as Record<string, unknown>) : undefined;

    const imageUrl = safeImageUrl(
      raw.imageUrl ??
      raw.img_src ??
      raw.image_url ??
      (typeof raw.image === "string" ? raw.image : undefined) ??
      raw.contentUrl ??
      raw.link ??
      nestedUrls.raw ??
      nestedUrls.full ??
      nestedUrls.regular ??
      nestedSrc.original ??
      nestedSrc.large2x ??
      nestedSrc.large,
    );
    if (!imageUrl || seen.has(imageUrl)) return [];
    seen.add(imageUrl);

    const sourceUrl = safeImageUrl(
      raw.url ??
      raw.source_url ??
      raw.hostPageUrl ??
      nestedImage?.contextLink ??
      nestedLinks.html ??
      raw.webpageUrl,
    ) || imageUrl;

    const thumbnailUrl = safeImageUrl(
      raw.thumbnailUrl ??
      raw.thumbnail ??
      raw.thumbnail_url ??
      raw.thumbnail_src ??
      nestedImage?.thumbnailLink ??
      nestedUrls.small ??
      nestedUrls.thumb ??
      nestedSrc.medium ??
      nestedSrc.small,
    );

    const id = typeof raw.id === "string" || typeof raw.id === "number"
      ? `${providerMeta?.providerId ?? "ext"}-${String(raw.id).slice(0, 60)}`
      : stableImageResultId(imageUrl, sourceUrl);

    const source = cleanMetadataText(
      raw.source ??
      raw.hostPageDisplayUrl ??
      raw.displayLink ??
      raw.engine ??
      raw.photographer ??
      "",
      160,
    );
    const photographer = cleanMetadataText(
      raw.photographer ?? (raw.user && typeof raw.user === "object" ? (raw.user as Record<string, unknown>).name : undefined),
      160,
    );
    const attribution = cleanMetadataText(raw.attribution ?? (photographer ? `Photo by ${photographer}` : ""), 200);
    const width = positiveInt(raw.width ?? nestedImage?.width);
    const height = positiveInt(raw.height ?? nestedImage?.height);
    const title = cleanMetadataText(raw.title ?? raw.alt_description ?? raw.alt ?? raw.description, 300) || "Image result";
    const content = cleanMetadataText(raw.content ?? raw.snippet ?? raw.description ?? raw.alt_description ?? "", 800);
    const license = cleanMetadataText(raw.license ?? "", 160);
    const licenseUrl = safeImageUrl(raw.licenseUrl);
    const mimeType = typeof raw.mimeType === "string" ? raw.mimeType.slice(0, 80) : undefined;

    return [{
      id,
      title,
      url: sourceUrl,
      content,
      imageUrl,
      ...(thumbnailUrl && thumbnailUrl !== imageUrl ? { thumbnailUrl } : {}),
      ...(source ? { source } : {}),
      ...(providerMeta?.provider ? { provider: providerMeta.provider } : {}),
      ...(providerMeta?.providerId ? { providerId: providerMeta.providerId } : {}),
      ...(attribution ? { attribution } : {}),
      ...(photographer ? { photographer } : {}),
      ...(typeof raw.publishedDate === "string" ? { publishedDate: raw.publishedDate.slice(0, 40) } : {}),
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
      ...(mimeType ? { mimeType } : {}),
      ...(license ? { license } : {}),
      ...(licenseUrl ? { licenseUrl } : {}),
    }];
  });
}
