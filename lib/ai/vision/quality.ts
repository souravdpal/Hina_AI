import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { computeDHashFromGray } from "./deduplication";
import type { ImageQuerySpec, VisionImageResult } from "./types";

const execFileAsync = promisify(execFile);

let decoderProbeCache: "magick" | "ffmpeg" | "none" | undefined;

async function detectPixelDecoder(): Promise<"magick" | "ffmpeg" | "none"> {
  if (decoderProbeCache) return decoderProbeCache;
  for (const bin of ["magick", "ffmpeg"] as const) {
    try {
      await execFileAsync(bin, ["-version"], { timeout: 1500 });
      decoderProbeCache = bin;
      return bin;
    } catch {
      // Try next binary
    }
  }
  decoderProbeCache = "none";
  return "none";
}

/**
 * Discrete 2D Laplacian variance over 8-bit grayscale pixels.
 * Used strictly as a blur-detection heuristic (not an absolute quality measurement).
 */
export function computeLaplacianVarianceFromGray(pixels: Uint8Array, width: number, height: number): number {
  if (width < 3 || height < 3 || pixels.length !== width * height) return 0;

  let sum = 0;
  let sumSq = 0;
  let count = 0;

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      const lap =
        pixels[idx - width] +
        pixels[idx - 1] +
        pixels[idx + 1] +
        pixels[idx + width] -
        4 * pixels[idx];
      sum += lap;
      sumSq += lap * lap;
      count++;
    }
  }

  if (count === 0) return 0;
  const mean = sum / count;
  return Math.max(0, sumSq / count - mean * mean);
}

export function normalizeSharpnessHeuristic(variance: number): number {
  if (!Number.isFinite(variance) || variance <= 0) return 0.1;
  // Smooth saturating curve: ~0.2 at var=50 (very soft), ~0.65 at var=400 (crisp), ~0.95 at var=1200+
  return Math.max(0.05, Math.min(1, 1 - Math.exp(-variance / 420)));
}

function runStdinBinary(
  cmd: string,
  args: string[],
  input: Uint8Array,
  timeoutMs = 2500,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      cmd,
      args,
      { encoding: "buffer", maxBuffer: 2 * 1024 * 1024, timeout: timeoutMs },
      (error, stdout) => {
        if (error) reject(error);
        else resolve(stdout as unknown as Buffer);
      },
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(Buffer.from(input));
  });
}

export async function decodeGrayscalePixels(
  bytes: Uint8Array,
  sampleSize = 96,
): Promise<{ pixels: Uint8Array; width: number; height: number } | null> {
  const decoder = await detectPixelDecoder();
  if (decoder === "none") return null;

  try {
    if (decoder === "magick") {
      // Force exact sampleSize x sampleSize grayscale output so dimensions are known deterministically.
      const out = await runStdinBinary("magick", [
        "-[0]",
        "-resize",
        `${sampleSize}x${sampleSize}!`,
        "-colorspace",
        "Gray",
        "-depth",
        "8",
        "gray:-",
      ], bytes);
      if (out.length === sampleSize * sampleSize) {
        return { pixels: new Uint8Array(out), width: sampleSize, height: sampleSize };
      }
    } else if (decoder === "ffmpeg") {
      const out = await runStdinBinary("ffmpeg", [
        "-loglevel",
        "error",
        "-i",
        "pipe:0",
        "-frames:v",
        "1",
        "-vf",
        `scale=${sampleSize}:${sampleSize}:flags=bilinear,format=gray`,
        "-f",
        "rawvideo",
        "pipe:1",
      ], bytes);
      if (out.length === sampleSize * sampleSize) {
        return { pixels: new Uint8Array(out), width: sampleSize, height: sampleSize };
      }
    }
  } catch {
    // Graceful fallback when an exotic/corrupt image cannot be decoded
  }
  return null;
}

export async function analyzeImageBytes(bytes: Uint8Array): Promise<{
  sharpnessVariance?: number;
  sharpnessScore?: number;
  perceptualHash?: string;
}> {
  const decoded = await decodeGrayscalePixels(bytes, 96);
  if (!decoded) return {};

  const variance = computeLaplacianVarianceFromGray(decoded.pixels, decoded.width, decoded.height);
  const sharpnessScore = normalizeSharpnessHeuristic(variance);
  const perceptualHash = computeDHashFromGray(decoded.pixels, decoded.width, decoded.height);

  return {
    sharpnessVariance: Math.round(variance * 100) / 100,
    sharpnessScore,
    ...(perceptualHash ? { perceptualHash } : {}),
  };
}

export function compositionScore(result: VisionImageResult, spec: ImageQuerySpec): number {
  if (!result.width || !result.height) return 0.5;
  const aspect = result.width / result.height;

  // Extreme banners or ultra-tall strips rarely compose well in editorial photography
  if (aspect > 3.6 || aspect < 0.28) return 0.15;

  if (spec.orientation === "tall") {
    return aspect <= 0.9 ? 0.95 : aspect <= 1.05 ? 0.65 : 0.25;
  }
  if (spec.orientation === "wide") {
    return aspect >= 1.2 ? 0.95 : aspect >= 0.95 ? 0.65 : 0.25;
  }
  if (spec.orientation === "square") {
    return Math.abs(aspect - 1) <= 0.18 ? 0.95 : Math.max(0.3, 0.9 - Math.abs(aspect - 1) * 0.5);
  }

  // Category-informed natural aspect preferences
  if (spec.category === "portrait" || spec.category === "photoshoot" || spec.category === "editorial") {
    if (aspect >= 0.55 && aspect <= 1.25) return 0.9;
    if (aspect > 1.25 && aspect <= 1.8) return 0.72;
    return 0.45;
  }
  if (spec.category === "nature" || spec.category === "architecture") {
    return aspect >= 1.1 && aspect <= 2.2 ? 0.9 : 0.68;
  }

  // Balanced editorial ratio
  return aspect >= 0.6 && aspect <= 1.85 ? 0.82 : 0.55;
}
