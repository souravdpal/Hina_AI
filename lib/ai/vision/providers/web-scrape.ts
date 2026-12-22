import { cleanMetadataText, safeImageUrl } from "./normalize";
import { stableImageResultId } from "../query_understanding";
import type { VisionImageResult } from "../types";

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const BAD_IMAGE_RE = /(?:logo|icon|favicon|avatar|sprite|badge|emoji|svg|1x1|pixel|spacer|placeholder|ads?|doubleclick)/i;

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "web";
  }
}

async function discoverTopPages(query: string, maxPages = 4): Promise<string[]> {
  const params = new URLSearchParams({ q: query.slice(0, 160), count: "8" });
  const res = await fetch(`https://www.bing.com/search?${params.toString()}`, {
    headers: { "User-Agent": UA, Accept: "text/html", "Accept-Language": "en-US,en;q=0.9" },
    signal: AbortSignal.timeout(4500),
    cache: "no-store",
  });
  if (!res.ok) return [];
  const html = await res.text();
  const urls: string[] = [];
  const seen = new Set<string>();
  const linkRe = /<li[^>]*class="b_algo"[^>]*>[\s\S]*?<h2[^>]*><a[^>]+href="(https?:\/\/[^"]+)"/gi;
  let m: RegExpExecArray | null;
  while ((m = linkRe.exec(html)) !== null && urls.length < maxPages) {
    const url = safeImageUrl(m[1]);
    if (!url || seen.has(url)) continue;
    if (/(?:youtube\.com|tiktok\.com|instagram\.com|facebook\.com|twitter\.com|x\.com)/i.test(url)) continue;
    seen.add(url);
    urls.push(url);
  }
  return urls;
}

function extractImagesFromHtml(html: string, pageUrl: string, fallbackTitle: string): VisionImageResult[] {
  const out: VisionImageResult[] = [];
  const seen = new Set<string>();
  const titleMatch = html.match(/<title[^>]*>([^<]{1,180})<\/title>/i);
  const pageTitle = cleanMetadataText(titleMatch?.[1] || fallbackTitle, 220) || fallbackTitle;
  const source = hostnameOf(pageUrl);

  const push = (rawUrl: string | undefined, alt?: string) => {
    if (!rawUrl || out.length >= 6) return;
    let resolved = rawUrl.trim();
    if (resolved.startsWith("//")) resolved = "https:" + resolved;
    else if (resolved.startsWith("/")) {
      try {
        resolved = new URL(resolved, pageUrl).href;
      } catch {
        return;
      }
    }
    const clean = safeImageUrl(resolved);
    if (!clean || seen.has(clean) || BAD_IMAGE_RE.test(clean)) return;
    seen.add(clean);
    out.push({
      id: stableImageResultId(clean, pageUrl),
      title: cleanMetadataText(alt || pageTitle, 220) || pageTitle,
      url: pageUrl,
      content: `Extracted from ${source}`,
      imageUrl: clean,
      source,
      provider: "Web Page Extract",
      providerId: "web-scrape",
    });
  };

  // 1. og:image & twitter:image (highest signal)
  const metaRe = /<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = metaRe.exec(html)) !== null) push(m[1], pageTitle);

  // 2. Large content images with jpg/jpeg/webp/png
  const imgRe = /<img[^>]+src=["']([^"']+\.(?:jpe?g|webp|png)(?:\?[^"']*)?)["'][^>]*>/gi;
  while ((m = imgRe.exec(html)) !== null && out.length < 6) {
    const tag = m[0];
    if (BAD_IMAGE_RE.test(tag)) continue;
    const altMatch = tag.match(/alt=["']([^"']{3,160})["']/i);
    push(m[1], altMatch?.[1]);
  }

  return out;
}

export async function scrapeImagesFromWebPages(query: string, limit = 8): Promise<VisionImageResult[]> {
  const pages = await discoverTopPages(query, 4);
  if (!pages.length) return [];

  const settled = await Promise.allSettled(
    pages.map(async (pageUrl) => {
      const res = await fetch(pageUrl, {
        headers: { "User-Agent": UA, Accept: "text/html", Referer: "https://www.bing.com/" },
        signal: AbortSignal.timeout(3500),
        cache: "no-store",
      });
      if (!res.ok) return [];
      const ct = res.headers.get("content-type") || "";
      if (!ct.includes("text/html")) return [];
      const html = (await res.text()).slice(0, 200_000);
      return extractImagesFromHtml(html, pageUrl, query);
    }),
  );

  const merged: VisionImageResult[] = [];
  const seen = new Set<string>();
  for (const s of settled) {
    if (s.status !== "fulfilled") continue;
    for (const img of s.value) {
      if (seen.has(img.imageUrl)) continue;
      seen.add(img.imageUrl);
      merged.push(img);
      if (merged.length >= limit) return merged;
    }
  }
  return merged;
}
