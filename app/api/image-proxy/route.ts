import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { MAX_REDIRECTS, readBounded, validatePublicUrl } from "@/lib/ai/vision/image_validator";

const MAX_PROXY_BYTES = 8 * 1024 * 1024;

export async function GET(request: Request) {
  if (!(await getSessionUser())) {
    return NextResponse.json({ error: "Sign in to load image previews." }, { status: 401 });
  }

  const params = new URL(request.url).searchParams;
  const rawUrl = params.get("url") ?? "";
  if (!rawUrl || rawUrl.length > 4096) {
    return NextResponse.json({ error: "Invalid image URL." }, { status: 400 });
  }

  try {
    let target = rawUrl;
    let upstream: Response | undefined;
    for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
      const url = await validatePublicUrl(target);
      const headers = new Headers({
        Accept: "image/avif,image/webp,image/png,image/jpeg,image/gif,image/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      });
      const referer = params.get("referer");
      let hasReferer = false;
      if (referer && referer.length <= 2048) {
        try {
          const safeReferer = new URL(referer);
          if (["http:", "https:"].includes(safeReferer.protocol)) {
            headers.set("Referer", safeReferer.href);
            hasReferer = true;
          }
        } catch {
          /* Ignore malformed referrers. */
        }
      }
      if (!hasReferer) headers.set("Referer", `${url.origin}/`);
      upstream = await fetch(url, { headers, redirect: "manual", signal: AbortSignal.timeout(12_000) });
      if (![301, 302, 303, 307, 308].includes(upstream.status)) break;
      const location = upstream.headers.get("location");
      if (!location || redirectCount === MAX_REDIRECTS) throw new Error("Image host redirected too many times.");
      target = new URL(location, url).href;
    }

    if (!upstream?.ok) {
      console.warn("Image preview upstream rejected the request", {
        host: new URL(target).hostname,
        status: upstream?.status ?? "unavailable",
      });
      return NextResponse.json({ error: `Image host returned HTTP ${upstream?.status ?? "unavailable"}.` }, { status: 502 });
    }
    const contentType = (upstream.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!contentType.startsWith("image/") || contentType === "image/svg+xml") {
      return NextResponse.json({ error: "The URL did not return a supported image." }, { status: 415 });
    }
    const bytes = await readBounded(upstream, MAX_PROXY_BYTES);
    return new Response(Buffer.from(bytes), {
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": "private, max-age=3600, stale-while-revalidate=86400",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Image preview failed.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
