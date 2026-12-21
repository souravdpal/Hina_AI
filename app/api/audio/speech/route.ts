import { createHash, randomUUID } from "node:crypto";
import { createWriteStream, createReadStream } from "node:fs";
import { mkdir, open, readFile, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getSettings } from "@/lib/setting/settings";
import { fetchProviderWithRetry } from "@/lib/ai/provider-retry";

async function getVoiceCacheDirectory(relativeFolder: string) {
  const normalized = relativeFolder.trim() || "voices";
  const segments = normalized.split("/");
  if (path.isAbsolute(normalized) || segments.some((part) => !part || part === "." || part === "..") || !/^[\w./ -]+$/.test(normalized)) {
    throw new Error("Voice storage path must be a simple relative folder inside data/.");
  }
  const dataRoot = path.resolve(process.cwd(), "data");
  await mkdir(dataRoot, { recursive: true });
  const root = await realpath(dataRoot);
  const directory = path.resolve(root, normalized);
  const relative = path.relative(root, directory);
  if (!relative || relative.startsWith(`..${path.sep}`) || relative === ".." || path.isAbsolute(relative)) {
    throw new Error("Voice storage path must be a subfolder of data/.");
  }
  await mkdir(directory, { recursive: true });
  const resolved = await realpath(directory);
  const resolvedRelative = path.relative(root, resolved);
  if (resolvedRelative.startsWith(`..${path.sep}`) || resolvedRelative === ".." || path.isAbsolute(resolvedRelative)) {
    throw new Error("Voice storage path must stay inside data/.");
  }
  return resolved;
}

function voiceCacheKey(input: { userId: number; text: string; provider: string; url: string; model: string; voice: string; speed: number }) {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

function normalizeAudioType(value: string | null): string | undefined {
  const type = value?.split(";")[0]?.trim().toLowerCase();
  if (type === "audio/wav" || type === "audio/x-wav" || type === "audio/wave") return "audio/wav";
  if (type === "audio/mpeg" || type === "audio/mp3") return "audio/mpeg";
  if (type === "audio/ogg" || type === "audio/webm" || type === "audio/flac" || type === "audio/aac") return type;
  return undefined;
}

function extensionForAudioType(type: string) {
  return ({ "audio/wav": "wav", "audio/mpeg": "mp3", "audio/ogg": "ogg", "audio/webm": "webm", "audio/flac": "flac", "audio/aac": "aac" } as Record<string, string>)[type] ?? "audio";
}

async function detectAudioType(filePath: string): Promise<string> {
  const file = await open(filePath, "r");
  try {
    const header = Buffer.alloc(12);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    const bytes = header.subarray(0, bytesRead);
    if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WAVE") return "audio/wav";
    if (bytes.toString("ascii", 0, 4) === "OggS") return "audio/ogg";
    if (bytes.toString("ascii", 0, 4) === "fLaC") return "audio/flac";
    if (bytes.toString("ascii", 0, 3) === "ID3" || (bytes.length > 1 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return "audio/mpeg";
    return "audio/mpeg";
  } finally {
    await file.close();
  }
}

async function cachedAudioType(mappingPath: string, audioPath: string): Promise<string> {
  try {
    const mapping = JSON.parse(await readFile(mappingPath, "utf8")) as { contentType?: unknown };
    const type = normalizeAudioType(typeof mapping.contentType === "string" ? mapping.contentType : null);
    if (type) return type;
  } catch {
    // Older cache entries have no type in their mapping; detect their container.
  }
  return detectAudioType(audioPath);
}

function audioResponse(body: ReadableStream<Uint8Array>, contentType: string, size?: number, cache = "MISS") {
  return new Response(body, {
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
      "X-Voice-Cache": cache,
      ...(size === undefined ? {} : { "Content-Length": String(size) }),
    },
  });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in first." }, { status: 401 });

  try {
    const body = (await request.json()) as { text?: unknown };
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text || text.length > 6000) {
      return NextResponse.json({ error: "Text must be between 1 and 6,000 characters." }, { status: 400 });
    }
    const result = await getSettings(user.id);
    if (!result.ok || !result.settings) return NextResponse.json({ error: "Could not load voice settings." }, { status: 500 });
    const settings = result.settings;
    if (settings.speechProvider === "browser") {
      return NextResponse.json({ error: "Browser speech should be played directly on this device." }, { status: 400 });
    }
    const configuredUrl = settings.speechApiUrl || "https://api.openai.com/v1/audio/speech";
    const url = settings.speechProvider === "kokoro"
      ? settings.speechApiUrl || "http://127.0.0.1:8880/v1/audio/speech"
      : configuredUrl === "https://api.openai.com/v1/audio/speech"
        ? (settings.completionUrl || "https://api.openai.com/v1/chat/completions").replace(/\/chat\/completions\/?$/, "").replace(/\/$/, "") + "/audio/speech"
        : configuredUrl;
    const speed = settings.speechQuality === "high" ? 0.96 : settings.speechQuality === "low" ? 1.08 : 1;
    const model = settings.speechModel || "tts-1";
    const voice = settings.speechVoice || (settings.speechProvider === "kokoro" ? "af_heart" : "nova");
    const cacheDirectory = await getVoiceCacheDirectory(settings.voiceStorePath || "voices");
    const userDirectory = path.join(cacheDirectory, String(user.id));
    await mkdir(userDirectory, { recursive: true });
    const provider = settings.speechProvider || "freellm";
    const digest = voiceCacheKey({ userId: user.id, text, provider, url, model, voice, speed });
    const mappingPath = path.join(userDirectory, `${digest}.json`);
    let audioPath = path.join(userDirectory, `${digest}.mp3`);
    try {
      const mapping = JSON.parse(await readFile(mappingPath, "utf8")) as { audioFile?: unknown };
      if (typeof mapping.audioFile === "string" && path.basename(mapping.audioFile) === mapping.audioFile && /^[\da-f]{64}\.(?:mp3|wav|ogg|webm|flac|aac|audio)$/.test(mapping.audioFile) && mapping.audioFile.startsWith(`${digest}.`)) {
        audioPath = path.join(userDirectory, mapping.audioFile);
      }
    } catch {
      // Older cache files use the original .mp3 filename.
    }
    try {
      const cached = await stat(audioPath);
      if (cached.isFile() && cached.size > 0) {
        const contentType = await cachedAudioType(mappingPath, audioPath);
        return audioResponse(Readable.toWeb(createReadStream(audioPath)) as ReadableStream<Uint8Array>, contentType, cached.size, "HIT");
      }
    } catch {
      // Cache miss; generate the audio below.
    }
    const apiKey = settings.speechApiKey || settings.apiKey || "";
    if (apiKey && !/^[\x21-\x7e]+$/.test(apiKey.trim())) {
      return NextResponse.json({ error: "The speech API key contains unsupported characters. Re-enter the key in Settings." }, { status: 400 });
    }
    const response = await fetchProviderWithRetry(() => fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey.trim() ? { Authorization: `Bearer ${apiKey.trim()}` } : {}),
      },
      body: JSON.stringify({
        model,
        input: text,
        voice,
        response_format: "mp3",
        speed,
      }),
      signal: AbortSignal.timeout(60000),
    }), { signal: request.signal, maxWaitMs: 90_000 });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 500);
      return NextResponse.json({ error: `Speech provider returned ${response.status}: ${detail || response.statusText}` }, { status: 502 });
    }
    if (!response.body) return NextResponse.json({ error: "Speech provider returned an empty audio response." }, { status: 502 });
    const contentType = normalizeAudioType(response.headers.get("content-type")) || "audio/mpeg";
    audioPath = path.join(userDirectory, `${digest}.${extensionForAudioType(contentType)}`);

    // Serve generated audio immediately while a second branch writes the durable
    // cache file and its text-to-voice mapping in the background.
    const [playbackStream, cacheStream] = response.body.tee();
    const tempAudio = path.join(userDirectory, `${digest}.${randomUUID()}.tmp`);
    const tempMapping = `${mappingPath}.${randomUUID()}.tmp`;
    void pipeline(
      Readable.fromWeb(cacheStream as import("node:stream/web").ReadableStream<Uint8Array>),
      createWriteStream(tempAudio, { flags: "wx" }),
    ).then(async () => {
      await rename(tempAudio, audioPath);
      await writeFile(tempMapping, JSON.stringify({ text, provider, model, voice, speed, contentType, createdAt: new Date().toISOString(), audioFile: path.basename(audioPath) }, null, 2), { flag: "wx" });
      await rename(tempMapping, mappingPath);
    }).catch(async (error: unknown) => {
      console.warn("Could not persist generated speech cache.", error);
      await Promise.all([unlink(tempAudio).catch(() => {}), unlink(tempMapping).catch(() => {})]);
    });

    return audioResponse(playbackStream, contentType);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Speech generation failed.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
