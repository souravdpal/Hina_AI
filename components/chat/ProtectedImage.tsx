"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Image as ImageIcon, Loader2, X } from "lucide-react";
import { imageResultMatches } from "@/lib/ai/image-relevance";

interface ProtectedImageProps {
  src?: string;
  fallbackSrc?: string;
  referer?: string;
  alt: string;
  className: string;
  fallbackClassName?: string;
  recoveryQuery?: string;
  proxy?: boolean;
  inline?: boolean;
  openOnClick?: boolean;
  onImageClick?: () => void;
  loading?: "eager" | "lazy";
}

interface RecoveredImage {
  url: string;
  referer: string;
  width?: number;
  height?: number;
}

interface PreviewState {
  key: string;
  attempts: number;
  recovered: RecoveredImage[];
  rounds: number;
  recovering: boolean;
  loaded: boolean;
}

const recoveryCache = new Map<string, Promise<RecoveredImage[]>>();
const MAX_RECOVERY_ROUNDS = 2;

function getImageSearchQuery(rawUrl: string, alt: string, recoveryQuery?: string) {
  let filename = "";
  try {
    const pathname = new URL(rawUrl).pathname;
    const pathSegments = pathname.split("/").filter(Boolean);
    filename = pathSegments[pathSegments.length - 1] ?? "";
    for (let i = 0; i < 2; i++) {
      try { filename = decodeURIComponent(filename); } catch { break; }
    }
  } catch { /* Use the alt text when the source is not a URL. */ }
  filename = filename
    .replace(/^\d{2,5}px-/i, "")
    .replace(/\.(?:jpe?g|png|gif|webp|avif|bmp)$/i, "")
    .replace(/[._-]+/g, " ")
    .replace(/\b(?:thumb|thumbnail|small|medium|large|cropped)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const usefulAlt = /^(?:image(?: in hina'?s response| result| preview)?|preview unavailable)$/i.test(alt.trim()) ? "" : alt.trim();
  // Signed/CDN image paths often have opaque filenames. Use the user's request
  // first so a blocked original can be replaced with a relevant result.
  // Keep this image's own label first. A single user request may mention
  // several people, and each failed preview needs to recover against its own
  // subject rather than whichever name happened to appear first in the prompt.
  const query = [usefulAlt, recoveryQuery?.trim(), filename].filter(Boolean).join(" ").replace(/\s+/g, " ").slice(0, 256);
  return query.length >= 3 ? query : "";
}

async function searchReplacementImages(query: string, relevanceQuery: string): Promise<RecoveredImage[]> {
  const cacheKey = `${query}\n${relevanceQuery}`;
  const cached = recoveryCache.get(cacheKey);
  if (cached) return cached;
  const search = (async () => {
    const response = await fetch("/api/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, kind: "images", count: 16 }),
      cache: "no-store",
    });
    if (!response.ok) throw new Error("Replacement image search failed.");
    const payload = await response.json() as { results?: Array<{ imageUrl?: string; url?: string; title?: string; width?: number; height?: number }> };
    const unique = new Set<string>();
    return (payload.results ?? []).filter((item) => imageResultMatches(relevanceQuery, { title: item.title ?? "", url: item.url ?? "", imageUrl: item.imageUrl })).flatMap((item) => {
      const url = item.imageUrl;
      if (!url || unique.has(url)) return [];
      unique.add(url);
      const width = item.width;
      const height = item.height;
      // Prefer full-size pictures and avoid tiny search-engine previews.
      if (width && height && (Math.max(width, height) < 700 || Math.min(width, height) < 350)) return [];
      return [{ url, referer: item.url ?? "", width, height }];
    });
  })();
  recoveryCache.set(cacheKey, search);
  if (recoveryCache.size > 64) recoveryCache.delete(recoveryCache.keys().next().value as string);
  try {
    return await search;
  } catch (error) {
    recoveryCache.delete(cacheKey);
    throw error;
  }
}

export function ProtectedImage({ src, fallbackSrc, referer, alt, className, fallbackClassName = "", recoveryQuery, proxy = true, inline = false, openOnClick = true, onImageClick, loading = "lazy" }: ProtectedImageProps) {
  const [preview, setPreview] = useState<PreviewState>({ key: "", attempts: 0, recovered: [], rounds: 0, recovering: false, loaded: false });
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const recoveryLock = useRef(false);
  const key = `${src ?? ""}\n${fallbackSrc ?? ""}\n${referer ?? ""}\n${alt}\n${recoveryQuery ?? ""}`;
  const activeKey = useRef(key);
  activeKey.current = key;
  const current = preview.key === key ? preview : { key, attempts: 0, recovered: [], rounds: 0, recovering: false, loaded: false };

  useEffect(() => {
    if (!lightboxOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLightboxOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [lightboxOpen]);

  const proxied = (url: string, sourcePage?: string) => {
    if (!proxy || !/^https?:\/\//i.test(url)) return url;
    let safeReferer = sourcePage;
    if (!safeReferer) {
      try { safeReferer = `${new URL(url).origin}/`; } catch { return url; }
    }
    return `/api/image-proxy?url=${encodeURIComponent(url)}&referer=${encodeURIComponent(safeReferer)}`;
  };
  const baseUrls = [src, fallbackSrc].filter((url): url is string => Boolean(url));
  const triedUrls = new Set(baseUrls);
  current.recovered.forEach((item) => triedUrls.add(item.url));
  const recoveredUrls = current.recovered.filter((item) => !baseUrls.includes(item.url));
  const candidates = [
    ...[...new Set(baseUrls)].flatMap((url) => [proxied(url, referer), url]),
    ...recoveredUrls.flatMap((item) => [proxied(item.url, item.referer || undefined), item.url]),
  ];
  const candidateSources = [
    ...[...new Set(baseUrls)].flatMap((url) => [{ url, recovered: false }, { url, recovered: false }]),
    ...recoveredUrls.flatMap((item) => [{ url: item.url, recovered: true }, { url: item.url, recovered: true }]),
  ];
  const uniqueCandidates = candidates.map((url, index) => ({ ...candidateSources[index], url })).filter((item, index, all) => all.findIndex((candidate) => candidate.url === item.url) === index);

  if (!src) return inline
    ? <span className={`inline-flex items-center justify-center bg-zinc-100 text-zinc-400 dark:bg-zinc-900 ${fallbackClassName}`} role="img" aria-label="No image preview"><ImageIcon className="h-6 w-6" /></span>
    : <div className={`flex items-center justify-center bg-zinc-100 text-zinc-400 dark:bg-zinc-900 ${fallbackClassName}`} aria-label="No image preview"><ImageIcon className="h-6 w-6" /></div>;

  const searchForReplacement = async (attempts: number) => {
    if (recoveryLock.current || current.rounds >= MAX_RECOVERY_ROUNDS || current.recovering) return;
    const baseQuery = getImageSearchQuery(src, alt, recoveryQuery);
    if (!baseQuery) return;
    const relevanceQuery = getImageSearchQuery(src, alt) || baseQuery;
    const query = current.rounds ? `${baseQuery} high resolution`.slice(0, 256) : baseQuery;
    recoveryLock.current = true;
    setPreview({ ...current, attempts, recovering: true });
    try {
      const replacements = await searchReplacementImages(query, relevanceQuery);
      const seen = new Set(triedUrls);
      const usable = replacements.filter((item) => !seen.has(item.url));
      usable.forEach((item) => seen.add(item.url));
      setPreview((latest) => latest.key === key
        ? { ...latest, attempts, recovered: [...latest.recovered, ...usable], rounds: latest.rounds + 1, recovering: false }
        : latest);
    } catch {
      setPreview((latest) => latest.key === key
        ? { ...latest, attempts, rounds: latest.rounds + 1, recovering: false }
        : latest);
    } finally {
      recoveryLock.current = false;
    }
  };

  const advance = () => {
    const nextAttempt = current.attempts + 1;
    setPreview((latest) => latest.key === key
      ? { ...latest, attempts: nextAttempt, loaded: false }
      : { key, attempts: nextAttempt, recovered: [], rounds: 0, recovering: false, loaded: false });
    if (nextAttempt >= uniqueCandidates.length) void searchForReplacement(nextAttempt);
  };

  if (current.attempts >= uniqueCandidates.length) {
    const label = current.recovering ? "Finding another image…" : "Preview unavailable";
    const status = <><Loader2 className={`h-4 w-4 shrink-0 ${current.recovering ? "animate-spin" : "hidden"}`} /><ImageIcon className={`h-4 w-4 shrink-0 ${current.recovering ? "hidden" : ""}`} /><span>{label}</span></>;
    return inline
      ? <span className={`inline-flex items-center justify-center gap-2 bg-zinc-100 px-3 text-xs text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400 ${fallbackClassName}`} role="status" aria-label={label}>{status}</span>
      : <div className={`flex items-center justify-center gap-2 bg-zinc-100 px-3 text-xs text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400 ${fallbackClassName}`} role="status" aria-label={label}>{status}</div>;
  }

  const candidate = uniqueCandidates[current.attempts];
  const image = <img
      src={candidate.url}
      alt={alt}
      loading={loading}
      decoding="async"
      fetchPriority={loading === "eager" ? "high" : "auto"}
      onError={advance}
      onLoad={(event) => {
        const imageElement = event.currentTarget;
        if (activeKey.current !== key) return;
        setPreview((latest) => {
          if (latest.key === key) return { ...latest, loaded: true };
          // Also handle a successful load when this component was reused for
          // a different source and still has the previous source's state key.
          return { ...current, key, loaded: true };
        });
        if (candidate.recovered && (Math.max(imageElement.naturalWidth, imageElement.naturalHeight) < 700 || Math.min(imageElement.naturalWidth, imageElement.naturalHeight) < 350)) advance();
      }}
      className={className}
    />;
  const inlineFrame = fallbackClassName.includes("h-full") ? "inline-block h-full w-full align-middle" : "inline-block min-h-40 min-w-56 align-middle";
  const previewImage = <span className={`relative ${inline ? inlineFrame : "block h-full w-full"}`}>
    {!current.loaded && <span className="absolute inset-0 z-[1] flex items-center justify-center gap-2 rounded-xl bg-zinc-200/80 text-xs text-zinc-500 animate-pulse dark:bg-zinc-900/90 dark:text-zinc-400" role="status"><Loader2 className="h-4 w-4 animate-spin" /><span className="sr-only">Loading image…</span></span>}
    {openOnClick || onImageClick
      ? <button type="button" onClick={() => (onImageClick ? onImageClick() : setLightboxOpen(true))} aria-label={`Open full-size image: ${alt}`} className={`${inline ? "inline-block align-middle" : "block h-full w-full"} cursor-zoom-in focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500`}>{image}</button>
      : image}
  </span>;

  return <>
    {previewImage}
    {lightboxOpen && openOnClick && typeof document !== "undefined" && createPortal(
      <div role="dialog" aria-modal="true" aria-label={alt || "Full-size image preview"} onClick={(event) => { if (event.target === event.currentTarget) setLightboxOpen(false); }} className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 p-4 backdrop-blur-sm sm:p-8">
        <button type="button" aria-label="Close image preview" onClick={() => setLightboxOpen(false)} className="absolute right-4 top-4 z-10 rounded-full border border-white/20 bg-black/50 p-2.5 text-white transition hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white"><X className="h-5 w-5" /></button>
        <div className="flex h-full w-full items-center justify-center" onClick={(event) => event.stopPropagation()}>
          <ProtectedImage src={fallbackSrc || src} fallbackSrc={src} referer={referer} alt={alt} recoveryQuery={recoveryQuery} className="max-h-[88dvh] max-w-[94vw] rounded-lg object-contain shadow-2xl" fallbackClassName="h-48 w-64 rounded-lg" inline openOnClick={false} />
        </div>
        <p className="absolute bottom-3 left-1/2 max-w-[90vw] -translate-x-1/2 truncate rounded-full bg-black/50 px-3 py-1.5 text-xs text-white/80">{alt}</p>
      </div>,
      document.body
    )}
  </>;
}
