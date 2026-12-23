import { createReadStream } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getSettings } from "@/lib/setting/settings";

const ALLOWED_EXTENSIONS = new Set([
  ".mp4",
  ".mkv",
  ".webm",
  ".mov",
  ".mp3",
  ".m4a",
  ".wav",
  ".flac",
  ".ogg",
]);

const MIME_TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".mkv": "video/x-matroska",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".flac": "audio/flac",
  ".ogg": "audio/ogg",
};

function sanitizeFilename(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 255) return null;
  if (trimmed.includes("/") || trimmed.includes("\\") || trimmed.includes("..") || trimmed.includes("\0")) {
    return null;
  }
  const ext = path.extname(trimmed).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) return null;
  if (path.basename(trimmed) !== trimmed) return null;
  return trimmed;
}

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Please sign in to play downloads." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const filename = sanitizeFilename(searchParams.get("filename"));
  if (!filename) {
    return NextResponse.json({ ok: false, error: "Invalid download filename." }, { status: 400 });
  }

  const setting = await getSettings(user.id);
  const storagePath = setting.playerStoragePath?.trim();
  if (!storagePath || !path.isAbsolute(storagePath)) {
    return NextResponse.json({ ok: false, error: "Set a cache folder in Settings → Local video player first." }, { status: 400 });
  }

  try {
    const resolvedStorage = await realpath(storagePath);
    const downloadsDir = path.join(resolvedStorage, "downloads");
    const resolvedDownloads = await realpath(downloadsDir);
    if (path.dirname(resolvedDownloads) !== resolvedStorage) {
      return NextResponse.json({ ok: false, error: "Invalid downloads directory." }, { status: 403 });
    }

    const candidate = path.join(resolvedDownloads, filename);
    const entryStat = await lstat(candidate);
    if (!entryStat.isFile() || entryStat.isSymbolicLink()) {
      return NextResponse.json({ ok: false, error: "Download file not found." }, { status: 404 });
    }

    const resolvedFile = await realpath(candidate);
    if (path.dirname(resolvedFile) !== resolvedDownloads) {
      return NextResponse.json({ ok: false, error: "Access denied." }, { status: 403 });
    }

    const fileSize = entryStat.size;
    const ext = path.extname(filename).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
    const rangeHeader = request.headers.get("range");

    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (!match) {
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${fileSize}` },
        });
      }
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= fileSize || end < start) {
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${fileSize}` },
        });
      }

      const chunkSize = end - start + 1;
      const nodeStream = createReadStream(resolvedFile, { start, end });
      const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;

      return new Response(webStream, {
        status: 206,
        headers: {
          "Content-Type": contentType,
          "Content-Length": String(chunkSize),
          "Content-Range": `bytes ${start}-${end}/${fileSize}`,
          "Accept-Ranges": "bytes",
          "Cache-Control": "private, max-age=3600",
        },
      });
    }

    const nodeStream = createReadStream(resolvedFile);
    const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;

    return new Response(webStream, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(fileSize),
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === "ENOENT") {
      return NextResponse.json({ ok: false, error: "Download file not found." }, { status: 404 });
    }
    return NextResponse.json({ ok: false, error: "Could not stream download." }, { status: 500 });
  }
}
