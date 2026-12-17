import { imageQueryTokens } from "./query_understanding";
import type { VisionImageResult } from "./types";

export function normalizeImageUrl(value: string) {
  try {
    const url = new URL(value);
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_.+|w|h|width|height|resize|size|quality|q|auto|fit|crop|dpr|format|fm)$/i.test(key)) {
        url.searchParams.delete(key);
      }
    }
    url.searchParams.sort();
    return url.href;
  } catch {
    return value.trim();
  }
}

export function perceptualHashFromLuminance(pixels: Uint8Array, width: number, height: number) {
  if (width < 8 || height < 8 || pixels.length !== width * height) return "";
  const samples = new Float64Array(64);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const sourceX = Math.min(width - 1, Math.floor(((x + 0.5) * width) / 8));
      const sourceY = Math.min(height - 1, Math.floor(((y + 0.5) * height) / 8));
      samples[y * 8 + x] = pixels[sourceY * width + sourceX];
    }
  }
  const mean = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  let hash = "";
  for (let index = 0; index < samples.length; index += 4) {
    let nibble = 0;
    for (let bit = 0; bit < 4; bit++) {
      if (samples[index + bit] >= mean) nibble |= 1 << bit;
    }
    hash += nibble.toString(16);
  }
  return hash;
}

/**
 * 64-bit difference hash (dHash) over a 9x8 downsampled grayscale grid.
 * Robust to resizing, compression artifacts, and minor brightness shifts.
 */
export function computeDHashFromGray(pixels: Uint8Array, width: number, height: number): string {
  if (width < 9 || height < 8 || pixels.length !== width * height) {
    return perceptualHashFromLuminance(pixels, width, height);
  }
  const grid = new Float64Array(9 * 8);
  for (let y = 0; y < 8; y++) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / 8));
    for (let x = 0; x < 9; x++) {
      const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / 9));
      grid[y * 9 + x] = pixels[sy * width + sx];
    }
  }
  let hash = "";
  let nibble = 0;
  let bitCount = 0;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const bit = grid[y * 9 + x] > grid[y * 9 + x + 1] ? 1 : 0;
      nibble |= bit << bitCount;
      bitCount++;
      if (bitCount === 4) {
        hash += nibble.toString(16);
        nibble = 0;
        bitCount = 0;
      }
    }
  }
  return hash;
}

export function perceptualHashDistance(first: string, second: string) {
  if (!/^[a-f0-9]{16}$/i.test(first) || !/^[a-f0-9]{16}$/i.test(second)) return Infinity;
  let distance = 0;
  for (let index = 0; index < first.length; index++) {
    let xor = parseInt(first[index], 16) ^ parseInt(second[index], 16);
    while (xor) {
      distance += xor & 1;
      xor >>>= 1;
    }
  }
  return distance;
}

function titleSignature(title: string) {
  return imageQueryTokens(title)
    .filter((token) => !/^(?:image|photo|picture|portrait|wallpaper|download|free|hd|4k)$/i.test(token))
    .sort()
    .join(" ");
}

export function deduplicateVisionResults(
  results: VisionImageResult[],
  options: {
    priorHashes?: string[];
    priorUrls?: string[];
    priorIds?: string[];
    hashThreshold?: number;
  } | string[] = {},
) {
  const opts = Array.isArray(options) ? { priorHashes: options } : options;
  const threshold = opts.hashThreshold ?? 6;
  const urls = new Set<string>((opts.priorUrls ?? []).map(normalizeImageUrl));
  const ids = new Set<string>(opts.priorIds ?? []);
  const titles = new Set<string>();
  const hashes = [...(opts.priorHashes ?? [])];

  return results.filter((result) => {
    if (ids.has(result.id)) return false;
    ids.add(result.id);

    const urlKey = normalizeImageUrl(result.imageUrl);
    if (!urlKey || urls.has(urlKey)) return false;
    urls.add(urlKey);

    if (result.thumbnailUrl) {
      const thumbKey = normalizeImageUrl(result.thumbnailUrl);
      if (thumbKey && thumbKey !== urlKey && urls.has(thumbKey)) return false;
    }

    if (result.perceptualHash) {
      if (hashes.some((hash) => perceptualHashDistance(hash, result.perceptualHash!) <= threshold)) {
        return false;
      }
      hashes.push(result.perceptualHash);
    }

    const sig = titleSignature(result.title);
    if (sig.length > 14) {
      if (titles.has(sig)) return false;
      titles.add(sig);
    }

    return true;
  });
}
