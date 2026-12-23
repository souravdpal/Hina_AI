import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { ImageQuerySpec, VisionImageResult } from "./types";

export const MIN_IMAGE_BYTES = 1024;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_REDIRECTS = 3;

const SUPPORTED_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/bmp",
]);

export function isPublicAddress(address: string) {
  if (isIP(address) === 4) {
    const octets = address.split(".").map(Number);
    const [a, b, c] = octets;
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 0 || b === 168)) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  if (isIP(address) === 6) {
    const normalized = address.toLowerCase();
    return normalized.startsWith("2") || normalized.startsWith("3");
  }
  return false;
}

export type PublicLookupFn = (
  hostname: string,
  options: { all: true; verbatim: true },
) => Promise<Array<{ address: string; family?: number }>>;

export async function validatePublicUrl(
  rawUrl: string,
  lookupFn: PublicLookupFn = lookup as unknown as PublicLookupFn,
): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("Invalid image URL.");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("Only public HTTP image URLs are supported.");
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    throw new Error("Private image hosts are not allowed.");
  }
  if (isIP(hostname)) {
    if (!isPublicAddress(hostname)) throw new Error("Private image hosts are not allowed.");
    return url;
  }
  const addresses = await lookupFn(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new Error("Private image hosts are not allowed.");
  }
  return url;
}

export async function readBounded(response: Response, maxBytes = MAX_IMAGE_BYTES): Promise<Uint8Array> {
  const announcedLength = Number(response.headers.get("content-length") ?? 0);
  if (announcedLength > maxBytes) throw new Error("Image exceeds maximum file size.");
  if (!response.body) {
    const buf = new Uint8Array(await response.arrayBuffer());
    if (buf.byteLength > maxBytes) throw new Error("Image exceeds maximum file size.");
    return buf;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new Error("Image exceeds maximum file size.");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export function detectImageMimeFromBytes(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) return "image/png";
  // GIF87a / GIF89a
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return "image/gif";
  // WEBP: RIFF....WEBP
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return "image/webp";
  // BMP
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return "image/bmp";
  // AVIF / HEIF: ....ftypavif / ftypavis
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (brand === "avif" || brand === "avis") return "image/avif";
  }
  return null;
}

export function extractImageDimensions(bytes: Uint8Array): { width: number; height: number } | undefined {
  const mime = detectImageMimeFromBytes(bytes);
  if (!mime) return undefined;

  if (mime === "image/png" && bytes.length >= 24) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    return width > 0 && height > 0 ? { width, height } : undefined;
  }

  if (mime === "image/gif" && bytes.length >= 10) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint16(6, true);
    const height = view.getUint16(8, true);
    return width > 0 && height > 0 ? { width, height } : undefined;
  }

  if (mime === "image/bmp" && bytes.length >= 26) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = Math.abs(view.getInt32(18, true));
    const height = Math.abs(view.getInt32(22, true));
    return width > 0 && height > 0 ? { width, height } : undefined;
  }

  if (mime === "image/webp" && bytes.length >= 30) {
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (chunk === "VP8 " && bytes.length >= 30) {
      const width = ((bytes[27] << 8) | bytes[26]) & 0x3fff;
      const height = ((bytes[29] << 8) | bytes[28]) & 0x3fff;
      return width > 0 && height > 0 ? { width, height } : undefined;
    }
    if (chunk === "VP8L" && bytes.length >= 25) {
      const bits = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      return width > 0 && height > 0 ? { width, height } : undefined;
    }
    if (chunk === "VP8X" && bytes.length >= 30) {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return width > 0 && height > 0 ? { width, height } : undefined;
    }
  }

  if (mime === "image/jpeg") {
    let offset = 2;
    while (offset + 8 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset++;
        continue;
      }
      while (offset < bytes.length && bytes[offset] === 0xff) offset++;
      if (offset >= bytes.length) break;
      const marker = bytes[offset++];
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) break;
      const segLen = (bytes[offset] << 8) | bytes[offset + 1];
      if (segLen < 2) break;
      // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
      const isSof = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
      if (isSof && offset + 7 <= bytes.length) {
        const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
        const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
        return width > 0 && height > 0 ? { width, height } : undefined;
      }
      offset += segLen;
    }
  }

  return undefined;
}

export interface ValidatedImagePayload {
  ok: boolean;
  reason?: string;
  mimeType?: string;
  byteLength?: number;
  width?: number;
  height?: number;
  bytes?: Uint8Array;
}

export async function fetchAndValidateImage(
  imageUrl: string,
  options: {
    referer?: string;
    timeoutMs?: number;
    maxBytes?: number;
    minBytes?: number;
    fetchFn?: typeof fetch;
    lookupFn?: PublicLookupFn;
    keepBytes?: boolean;
  } = {},
): Promise<ValidatedImagePayload> {
  const fetchFn = options.fetchFn ?? fetch;
  const lookupFn = options.lookupFn ?? lookup;
  const timeoutMs = options.timeoutMs ?? 3_000;
  const maxBytes = options.maxBytes ?? MAX_IMAGE_BYTES;
  const minBytes = options.minBytes ?? MIN_IMAGE_BYTES;

  try {
    let target = imageUrl;
    let upstream: Response | undefined;
    for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect++) {
      const url = await validatePublicUrl(target, lookupFn);
      const headers = new Headers({
        Accept: "image/avif,image/webp,image/png,image/jpeg,image/gif,image/*;q=0.8",
        "User-Agent": "Mozilla/5.0 (compatible; HinaVision/1.0)",
      });
      if (options.referer) {
        try {
          const refUrl = new URL(options.referer);
          if (["http:", "https:"].includes(refUrl.protocol)) headers.set("Referer", refUrl.href);
        } catch { /* ignore invalid referer */ }
      } else {
        headers.set("Referer", `${url.origin}/`);
      }

      upstream = await fetchFn(url.href, {
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
      if (![301, 302, 303, 307, 308].includes(upstream.status)) break;
      const location = upstream.headers.get("location");
      if (!location || redirect === MAX_REDIRECTS) {
        return { ok: false, reason: "Too many redirects" };
      }
      target = new URL(location, url).href;
    }

    if (!upstream || !upstream.ok) {
      return { ok: false, reason: `HTTP ${upstream?.status ?? "error"}` };
    }

    const headerMime = (upstream.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (headerMime && (!SUPPORTED_IMAGE_MIMES.has(headerMime) && !headerMime.startsWith("image/"))) {
      return { ok: false, reason: `Unsupported MIME type: ${headerMime}` };
    }
    if (headerMime === "image/svg+xml") {
      return { ok: false, reason: "SVG images are excluded" };
    }

    const bytes = await readBounded(upstream, maxBytes);
    if (bytes.byteLength < minBytes) {
      return { ok: false, reason: "Image file is too small" };
    }

    const detectedMime = detectImageMimeFromBytes(bytes);
    if (!detectedMime) {
      return { ok: false, reason: "Invalid image magic bytes" };
    }

    const dimensions = extractImageDimensions(bytes);
    return {
      ok: true,
      mimeType: detectedMime,
      byteLength: bytes.byteLength,
      ...(dimensions ? { width: dimensions.width, height: dimensions.height } : {}),
      ...(options.keepBytes ? { bytes } : {}),
    };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : "Image validation failed",
    };
  }
}

export function validateResolutionAgainstSpec(
  width: number | undefined,
  height: number | undefined,
  spec: Pick<ImageQuerySpec, "minimumWidth" | "minimumHeight">,
): { ok: boolean; reason?: string } {
  if (!width || !height) return { ok: true };
  if (width < 200 || height < 200) {
    return { ok: false, reason: "Tiny thumbnail image rejected" };
  }
  const minLong = Math.max(spec.minimumWidth, spec.minimumHeight);
  const minShort = Math.min(spec.minimumWidth, spec.minimumHeight);
  const actualLong = Math.max(width, height);
  const actualShort = Math.min(width, height);
  if (actualLong < minLong || actualShort < minShort) {
    return { ok: false, reason: `Below minimum resolution (${width}x${height})` };
  }
  return { ok: true };
}

export async function validateCandidateBatch(
  candidates: VisionImageResult[],
  spec: ImageQuerySpec,
  options: {
    validateBytes?: boolean;
    maxProbe?: number;
    concurrency?: number;
    fetchFn?: typeof fetch;
    lookupFn?: PublicLookupFn;
    onBytes?: (result: VisionImageResult, bytes: Uint8Array) => Promise<VisionImageResult> | VisionImageResult;
  } = {},
): Promise<{
  valid: VisionImageResult[];
  rejected: Array<{ id: string; reason: string }>;
}> {
  const valid: VisionImageResult[] = [];
  const rejected: Array<{ id: string; reason: string }> = [];
  const maxProbe = options.maxProbe ?? 24;
  const concurrency = options.concurrency ?? 6;
  const shouldProbeBytes = options.validateBytes !== false;

  // Step 1: fast static checks (URL scheme + private host patterns + known tiny resolution)
  const staticPassed: VisionImageResult[] = [];
  for (const item of candidates) {
    try {
      const parsed = new URL(item.imageUrl);
      if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
        rejected.push({ id: item.id, reason: "Unsafe image URL scheme" });
        continue;
      }
      const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
      if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
        rejected.push({ id: item.id, reason: "Private host blocked" });
        continue;
      }
      if (isIP(host) && !isPublicAddress(host)) {
        rejected.push({ id: item.id, reason: "Private IP blocked" });
        continue;
      }
    } catch {
      rejected.push({ id: item.id, reason: "Invalid image URL" });
      continue;
    }

    if (item.mimeType && (item.mimeType === "image/svg+xml" || !item.mimeType.startsWith("image/"))) {
      rejected.push({ id: item.id, reason: `Unsupported MIME type: ${item.mimeType}` });
      continue;
    }

    const resCheck = validateResolutionAgainstSpec(item.width, item.height, spec);
    if (!resCheck.ok) {
      rejected.push({ id: item.id, reason: resCheck.reason! });
      continue;
    }
    staticPassed.push(item);
  }

  if (!shouldProbeBytes) {
    return {
      valid: staticPassed.map((item) => ({ ...item, validated: true })),
      rejected,
    };
  }

  // Step 2: bounded concurrent network probe on top candidates
  const toProbe = staticPassed.slice(0, maxProbe);
  const remainder = staticPassed.slice(maxProbe);

  let cursor = 0;
  const worker = async () => {
    while (cursor < toProbe.length) {
      const idx = cursor++;
      const item = toProbe[idx];
      const probeUrl = item.thumbnailUrl || item.imageUrl;
      let inspectedUrl = probeUrl;
      let probe = await fetchAndValidateImage(probeUrl, {
        referer: item.url,
        fetchFn: options.fetchFn,
        lookupFn: options.lookupFn,
        keepBytes: Boolean(options.onBytes),
        timeoutMs: 4500,
      });
      if (!probe.ok && probeUrl !== item.imageUrl) {
        inspectedUrl = item.imageUrl;
        probe = await fetchAndValidateImage(item.imageUrl, {
          referer: item.url,
          fetchFn: options.fetchFn,
          lookupFn: options.lookupFn,
          keepBytes: Boolean(options.onBytes),
          timeoutMs: 4500,
        });
      }

      if (!probe.ok) {
        rejected.push({ id: item.id, reason: probe.reason || "Broken image response" });
        continue;
      }

      const finalWidth = item.width ?? (inspectedUrl === item.imageUrl ? probe.width : undefined);
      const finalHeight = item.height ?? (inspectedUrl === item.imageUrl ? probe.height : undefined);
      const resCheck = validateResolutionAgainstSpec(finalWidth, finalHeight, spec);
      if (!resCheck.ok) {
        rejected.push({ id: item.id, reason: resCheck.reason! });
        continue;
      }

      let updated: VisionImageResult = {
        ...item,
        ...(finalWidth ? { width: finalWidth } : {}),
        ...(finalHeight ? { height: finalHeight } : {}),
        ...(probe.mimeType ? { mimeType: probe.mimeType } : {}),
        ...(probe.byteLength ? { byteLength: probe.byteLength } : {}),
        validated: true,
      };

      if (options.onBytes && probe.bytes) {
        updated = await options.onBytes(updated, probe.bytes);
      }
      valid.push(updated);
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, toProbe.length) }, () => worker()));

  for (const extra of remainder) {
    valid.push({ ...extra, validated: false });
  }

  return { valid, rejected };
}
