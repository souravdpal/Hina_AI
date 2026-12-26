"use client";

import React, { useSyncExternalStore } from "react";
import {
  Download,
  ExternalLink,
  FileArchive,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Globe,
  Layers,
  PlayCircle,
} from "lucide-react";

import type { ArtifactKind, ExtractedArtifact } from "@/interface";

export type { ArtifactKind, ExtractedArtifact };

const IMAGE_EXT_REGEX = /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)(\?.*)?$/i;
const REAL_DOWNLOAD_PATH_REGEX = /^\/api\/(?:skill-output|files)(?:[/?#]|$)/i;

function subscribeNoop() {
  return () => {};
}

function getClientHost(): string {
  return window.location.host;
}

function getClientOrigin(): string {
  return window.location.origin;
}

export function extractYouTubeId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl, "https://placeholder.local");
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();

    if (host === "youtu.be") {
      const id = parsed.pathname.split("/").filter(Boolean)[0];
      return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }

    if (
      host === "youtube.com" ||
      host === "m.youtube.com" ||
      host === "music.youtube.com" ||
      host === "youtube-nocookie.com"
    ) {
      const vParam = parsed.searchParams.get("v");
      if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) return vParam;

      const parts = parsed.pathname.split("/").filter(Boolean);
      if (
        parts.length >= 2 &&
        ["embed", "shorts", "live", "v"].includes(parts[0]) &&
        /^[a-zA-Z0-9_-]{11}$/.test(parts[1])
      ) {
        return parts[1];
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function isImageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl, "https://placeholder.local");
    const format = parsed.searchParams.get("format") ?? parsed.searchParams.get("fm") ?? parsed.searchParams.get("type");
    const hostImage = parsed.hostname.toLowerCase() === "images.unsplash.com" && parsed.pathname.startsWith("/photo-");
    return IMAGE_EXT_REGEX.test(parsed.pathname) || Boolean(format && /^(png|jpe?g|gif|webp|avif|bmp)$/i.test(format)) || hostImage;
  } catch {
    return IMAGE_EXT_REGEX.test(rawUrl);
  }
}

function isRealDownloadEndpoint(rawUrl: string, currentHost: string, currentOrigin: string): boolean {
  const isRelativePath = rawUrl.startsWith("/") && !rawUrl.startsWith("//");
  if (isRelativePath) return REAL_DOWNLOAD_PATH_REGEX.test(rawUrl);
  try {
    const parsed = new URL(rawUrl, currentOrigin || "https://placeholder.local");
    if (currentHost && parsed.host === currentHost) {
      return REAL_DOWNLOAD_PATH_REGEX.test(parsed.pathname);
    }
    return false;
  } catch {
    return false;
  }
}

function checkSameDomain(rawUrl: string, currentHost: string, currentOrigin: string): {
  isSameDomain: boolean;
  hostname: string;
  filename: string;
} {
  const isRelativePath = rawUrl.startsWith("/") && !rawUrl.startsWith("//");
  try {
    const base = currentOrigin || "https://placeholder.local";
    const parsed = new URL(rawUrl, base);
    const same = isRelativePath || (Boolean(currentHost) && parsed.host === currentHost);
    const pathParam = parsed.searchParams.get("path") || "";
    const targetPath = pathParam || parsed.pathname;
    const segments = targetPath.split("/").filter(Boolean);
    const lastSeg = segments[segments.length - 1] || parsed.hostname || "download";
    return {
      isSameDomain: same,
      hostname: isRelativePath ? currentHost || "this-site" : parsed.hostname,
      filename: decodeURIComponent(lastSeg),
    };
  } catch {
    return {
      isSameDomain: isRelativePath,
      hostname: currentHost || "link",
      filename: "file",
    };
  }
}

/**
 * Extracts links, markdown images, YouTube URLs, and real same-domain download
 * endpoints (/api/skill-output, /api/files) from AI text while ignoring code
 * blocks and plain filesystem paths (like /navidrome_best.toml).
 */
export function extractArtifactsFromContent(
  content: string,
  currentHost: string,
  currentOrigin: string
): ExtractedArtifact[] {
  const withoutCode = content
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .replace(/`[^`\n]+`/g, " ");

  const found = new Map<string, ExtractedArtifact>();

  const addArtifact = (rawUrl: string, rawLabel?: string, forceImage = false) => {
    const cleanUrl = rawUrl.trim();
    if (!cleanUrl) return;
    const isRelativePath = cleanUrl.startsWith("/") && !cleanUrl.startsWith("//");
    if (!/^https?:\/\//i.test(cleanUrl) && !isRelativePath) {
      return;
    }

    if (found.has(cleanUrl)) return;

    const ytId = extractYouTubeId(cleanUrl);
    const imgMatch = forceImage || isImageUrl(cleanUrl);
    const isDownloadRoute = isRealDownloadEndpoint(cleanUrl, currentHost, currentOrigin);
    const { isSameDomain, hostname, filename } = checkSameDomain(
      cleanUrl,
      currentHost,
      currentOrigin
    );

    // Ignore relative paths that aren't real Dione download routes (prevents 404 cards for /file.toml, /etc/..., etc.)
    if (isRelativePath && !isDownloadRoute && !imgMatch) {
      return;
    }

    let kind: ArtifactKind = "link";
    if (ytId) kind = "youtube";
    else if (imgMatch) kind = "image";
    else if (isSameDomain && isDownloadRoute) kind = "download";
    else if (isSameDomain) return;

    found.set(cleanUrl, {
      url: cleanUrl,
      label: rawLabel?.trim() || (kind === "download" ? filename : hostname),
      kind,
      isSameDomain,
      hostname,
      filename,
      youtubeId: ytId ?? undefined,
    });
  };

  // 1. Markdown images: [url]
  for (const m of withoutCode.matchAll(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+|\/[^\s)]*)\)/g)) {
    addArtifact(m[2], m[1] || undefined, true);
  }

  // 2. Markdown links: [label](url)
  for (const m of withoutCode.matchAll(/(?<!!)\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]*)\)/g)) {
    addArtifact(m[2], m[1]);
  }

  // 3. Bare HTTP(S) URLs and real /api/(skill-output|files) routes only
  const scrubbedMarkdown = withoutCode
    .replace(/!?\[([^\]]*)\]\(([^)]+)\)/g, " ");

  for (const m of scrubbedMarkdown.matchAll(/(https?:\/\/[^\s<>()]+|\/api\/(?:skill-output|files)[^\s<>()]*)/gi)) {
    let url = m[1].replace(/[.,;!?)]+$/, "");
    if (url.endsWith(")") && !url.includes("(")) {
      url = url.slice(0, -1);
    }
    addArtifact(url);
  }

  return Array.from(found.values());
}

function getFileIcon(filename: string) {
  const lower = filename.toLowerCase();
  if (/\.(zip|tar|gz|rar|7z)$/.test(lower)) return <FileArchive className="h-4 w-4" />;
  if (/\.(csv|xlsx|xls|tsv)$/.test(lower)) return <FileSpreadsheet className="h-4 w-4" />;
  if (/\.(ts|tsx|js|jsx|py|json|html|css|md|sh|sql)$/.test(lower)) {
    return <FileCode2 className="h-4 w-4" />;
  }
  return <FileText className="h-4 w-4" />;
}

function YouTubeArtifactCard({ artifact }: { artifact: ExtractedArtifact }) {
  return (
    <div className="w-full max-w-xl overflow-hidden rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-950">
      <div className="flex items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-300">
        <span className="inline-flex items-center gap-1.5 font-medium truncate">
          <PlayCircle className="h-3.5 w-3.5 text-rose-500 shrink-0" />
          <span className="truncate">
            {artifact.label !== artifact.hostname ? artifact.label : "YouTube Video"}
          </span>
        </span>
        <a
          href={artifact.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-zinc-800 hover:text-white transition-colors shrink-0"
        >
          <span>Watch on YouTube</span>
          <ExternalLink className="h-3 w-3" />
        </a>
      </div>
      <div className="relative aspect-video w-full max-w-xl bg-black">
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${artifact.youtubeId}`}
          title={artifact.label || "YouTube video player"}
          loading="lazy"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
          className="absolute inset-0 h-full w-full border-0"
        />
      </div>
    </div>
  );
}

export function LinkArtifacts({ content, youtubeOnly = false }: { content: string; youtubeOnly?: boolean }) {
  const currentHost = useSyncExternalStore(subscribeNoop, getClientHost, () => "");
  const currentOrigin = useSyncExternalStore(subscribeNoop, getClientOrigin, () => "");

  const allArtifacts = extractArtifactsFromContent(content, currentHost, currentOrigin);
  // Image URLs are rendered inline where they occur in the message body.
  const artifacts = allArtifacts.filter((artifact) => artifact.kind !== "image" && (!youtubeOnly || artifact.kind === "youtube"));
  if (artifacts.length === 0) return null;

  const youtubeArtifacts = artifacts.filter((a) => a.kind === "youtube");
  const linkArtifacts = artifacts.filter(
    (a) => a.kind === "download" || a.kind === "link"
  );

  return (
    <div className="mt-4 space-y-3 border-t border-zinc-200/80 dark:border-zinc-800 pt-3">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
        <Layers className="h-3.5 w-3.5" />
        <span>Artifacts & Media ({artifacts.length})</span>
      </div>

      {youtubeArtifacts.length > 0 && (
        <div className="space-y-3">
          {youtubeArtifacts.map((artifact) => <YouTubeArtifactCard key={artifact.url} artifact={artifact} />)}
        </div>
      )}

      {linkArtifacts.length > 0 && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {linkArtifacts.map((artifact) => {
            if (artifact.isSameDomain) {
              return (
                <div
                  key={artifact.url}
                  className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200/90 dark:border-emerald-500/30 bg-emerald-50/50 dark:bg-emerald-950/20 px-3 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                      {getFileIcon(artifact.filename)}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        {artifact.label}
                      </p>
                      <p className="truncate text-[11px] text-emerald-700 dark:text-emerald-400">
                        Same-domain • Downloadable
                      </p>
                    </div>
                  </div>
                  <a
                    href={artifact.url}
                    download={artifact.filename}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 transition-colors"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download</span>
                  </a>
                </div>
              );
            }

            return (
              <a
                key={artifact.url}
                href={artifact.url}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex items-center justify-between gap-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-950/60 px-3 py-2.5 hover:border-indigo-300 dark:hover:border-indigo-500/50 hover:bg-white dark:hover:bg-zinc-900 transition-all"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-200/70 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 group-hover:text-indigo-500 transition-colors">
                    <Globe className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      {artifact.label}
                    </p>
                    <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                      {artifact.hostname}
                    </p>
                  </div>
                </div>
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-zinc-400 group-hover:text-indigo-500 transition-colors" />
              </a>
            );
          })}
        </div>
      )}
    </div>
  );
}