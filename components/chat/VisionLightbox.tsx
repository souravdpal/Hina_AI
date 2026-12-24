"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Info,
  Maximize2,
  Minimize2,
  Sparkles,
  SunMedium,
  ThumbsDown,
  X,
} from "lucide-react";
import type { ChatSearchResult } from "@/interface/chat";
import { ProtectedImage } from "./ProtectedImage";

interface VisionLightboxProps {
  items: ChatSearchResult[];
  activeIndex: number;
  savedIds: Set<string>;
  onClose: () => void;
  onNavigate: (index: number) => void;
  onToggleSave: (item: ChatSearchResult) => void;
  onReject?: (item: ChatSearchResult) => void;
  onMoreLikeThis?: (item: ChatSearchResult, index: number) => void;
}

export function VisionLightbox({
  items,
  activeIndex,
  savedIds,
  onClose,
  onNavigate,
  onToggleSave,
  onReject,
  onMoreLikeThis,
}: VisionLightboxProps) {
  const [fitMode, setFitMode] = useState<"fit" | "zoom">("fit");
  const [brightness, setBrightness] = useState(100);
  const [showInfo, setShowInfo] = useState(false);

  const item = items[activeIndex];
  const hasPrev = activeIndex > 0;
  const hasNext = activeIndex < items.length - 1;
  const isSaved = Boolean(item?.id && savedIds.has(item.id));

  useEffect(() => {
    if (!item) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      else if (event.key === "ArrowLeft" && activeIndex > 0) onNavigate(activeIndex - 1);
      else if (event.key === "ArrowRight" && activeIndex < items.length - 1) onNavigate(activeIndex + 1);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [item, activeIndex, items.length, onClose, onNavigate]);

  if (!item || typeof document === "undefined") return null;

  const originalUrl = item.imageUrl || item.thumbnailUrl || item.url;
  const resolutionLabel = item.width && item.height ? `${item.width} × ${item.height}` : null;
  let hostLabel = item.source || "";
  if (!hostLabel) {
    try {
      hostLabel = new URL(item.url || originalUrl).hostname.replace(/^www\./, "");
    } catch {
      hostLabel = "";
    }
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={item.title || "Image viewer"}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[120] flex flex-col bg-black/95 text-zinc-100 backdrop-blur-md"
    >
      {/* Top editorial toolbar */}
      <header className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-medium text-white backdrop-blur-md">
            <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
            <span>Dione Vision</span>
            <span className="text-white/50">·</span>
            <span className="tabular-nums text-white/80">
              {activeIndex + 1} / {items.length}
            </span>
          </span>
          {resolutionLabel && (
            <span className="hidden rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-mono text-zinc-300 sm:inline-flex">
              {resolutionLabel}
            </span>
          )}
          {item.license && (
            <span className="hidden rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] text-emerald-300 md:inline-flex">
              {item.license}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFitMode((m) => (m === "fit" ? "zoom" : "fit"))}
            title={fitMode === "fit" ? "Inspect 100% zoom" : "Fit to screen"}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-zinc-100 transition hover:bg-white/20"
          >
            {fitMode === "fit" ? <Maximize2 className="h-3.5 w-3.5" /> : <Minimize2 className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{fitMode === "fit" ? "Fit" : "Zoom"}</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleSave(item)}
            title={isSaved ? "Remove from saved" : "Save image"}
            aria-pressed={isSaved}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
              isSaved
                ? "border-amber-400/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                : "border-white/15 bg-white/10 text-zinc-100 hover:bg-white/20"
            }`}
          >
            <Bookmark className={`h-3.5 w-3.5 ${isSaved ? "fill-current" : ""}`} />
            <span className="hidden sm:inline">{isSaved ? "Saved" : "Save"}</span>
          </button>

          {onMoreLikeThis && (
            <button
              type="button"
              onClick={() => {
                onMoreLikeThis(item, activeIndex);
                onClose();
              }}
              title="Find more like this image"
              className="hidden items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-zinc-100 transition hover:bg-white/20 sm:inline-flex"
            >
              <Sparkles className="h-3.5 w-3.5 text-indigo-300" />
              <span>More like this</span>
            </button>
          )}

          {onReject && (
            <button
              type="button"
              onClick={() => onReject(item)}
              title="Hide / mark not relevant"
              className="inline-flex items-center justify-center rounded-full border border-white/15 bg-white/10 p-2 text-zinc-300 transition hover:border-rose-400/40 hover:bg-rose-500/20 hover:text-rose-200"
            >
              <ThumbsDown className="h-3.5 w-3.5" />
            </button>
          )}

          <a
            href={originalUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Open original image in new tab"
            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-zinc-100 transition hover:bg-white/20"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Original</span>
          </a>

          {item.scoreBreakdown && (
            <button
              type="button"
              onClick={() => setShowInfo((v) => !v)}
              title="Toggle ranking & quality details"
              aria-expanded={showInfo}
              className={`inline-flex items-center justify-center rounded-full border p-2 transition ${
                showInfo
                  ? "border-indigo-400/50 bg-indigo-500/25 text-indigo-200"
                  : "border-white/15 bg-white/10 text-zinc-300 hover:bg-white/20"
              }`}
            >
              <Info className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close image viewer"
            className="inline-flex items-center justify-center rounded-full border border-white/15 bg-white/10 p-2 text-white transition hover:bg-white/20"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main image stage */}
      <div
        className={`relative flex flex-1 min-h-0 items-center justify-center px-4 sm:px-14 ${
          fitMode === "zoom" ? "overflow-auto" : "overflow-hidden"
        }`}
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        {hasPrev && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onNavigate(activeIndex - 1);
            }}
            aria-label="Previous image"
            className="absolute left-3 top-1/2 z-20 -translate-y-1/2 rounded-full border border-white/15 bg-black/60 p-2.5 text-white shadow-lg backdrop-blur-md transition hover:bg-white/20 sm:left-5"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}

        <div
          className="relative flex items-center justify-center"
          style={{ filter: `brightness(${brightness}%)` }}
          onClick={(event) => event.stopPropagation()}
        >
          <ProtectedImage
            src={originalUrl}
            fallbackSrc={item.thumbnailUrl}
            referer={item.url}
            alt={item.title}
            className={
              fitMode === "fit"
                ? "max-h-[76dvh] max-w-[90vw] rounded-2xl object-contain shadow-2xl transition-all duration-200"
                : "max-w-none rounded-xl object-contain shadow-2xl"
            }
            fallbackClassName="h-64 w-80 rounded-2xl"
            inline
            openOnClick={false}
          />
        </div>

        {hasNext && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onNavigate(activeIndex + 1);
            }}
            aria-label="Next image"
            className="absolute right-3 top-1/2 z-20 -translate-y-1/2 rounded-full border border-white/15 bg-black/60 p-2.5 text-white shadow-lg backdrop-blur-md transition hover:bg-white/20 sm:right-5"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}

        {/* Floating brightness control pill */}
        <div
          onClick={(event) => event.stopPropagation()}
          className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2.5 rounded-full border border-white/15 bg-zinc-900/85 px-3.5 py-1.5 backdrop-blur-md shadow-xl"
        >
          <SunMedium className="h-3.5 w-3.5 text-zinc-300" />
          <input
            type="range"
            min={55}
            max={135}
            value={brightness}
            aria-label="Adjust viewer brightness"
            onChange={(event) => setBrightness(Number(event.target.value))}
            className="h-1 w-24 accent-indigo-400 cursor-pointer"
          />
        </div>

        {/* Optional ranking breakdown popover */}
        {showInfo && item.scoreBreakdown && (
          <aside
            onClick={(event) => event.stopPropagation()}
            className="absolute right-4 top-2 z-30 w-72 rounded-2xl border border-white/15 bg-zinc-900/95 p-3.5 text-xs shadow-2xl backdrop-blur-md sm:right-14"
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="font-semibold text-white">Ranking &amp; Quality Breakdown</span>
              {typeof item.score === "number" && (
                <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                  {Math.round(item.score * 100)}%
                </span>
              )}
            </div>
            <dl className="space-y-1.5 text-[11px] text-zinc-300">
              <div className="flex justify-between">
                <dt>Semantic relevance (45%)</dt>
                <dd className="font-mono">{Math.round(item.scoreBreakdown.semantic * 100)}%</dd>
              </div>
              <div className="flex justify-between">
                <dt>Image quality (25%)</dt>
                <dd className="font-mono">{Math.round(item.scoreBreakdown.imageQuality * 100)}%</dd>
              </div>
              <div className="flex justify-between">
                <dt>Resolution fit (15%)</dt>
                <dd className="font-mono">{Math.round(item.scoreBreakdown.resolution * 100)}%</dd>
              </div>
              <div className="flex justify-between">
                <dt>Composition (10%)</dt>
                <dd className="font-mono">{Math.round(item.scoreBreakdown.composition * 100)}%</dd>
              </div>
              <div className="flex justify-between">
                <dt>Source reliability (5%)</dt>
                <dd className="font-mono">{Math.round(item.scoreBreakdown.sourceReliability * 100)}%</dd>
              </div>
              {item.rankDebug && (
                <div className="mt-2 border-t border-white/10 pt-2 text-[10px] text-zinc-400 space-y-0.5">
                  <div>Method: {item.rankDebug.semanticMethod}</div>
                  {item.rankDebug.sharpnessMeasured && typeof item.rankDebug.sharpnessVariance === "number" && (
                    <div>Laplacian variance: {item.rankDebug.sharpnessVariance}</div>
                  )}
                  <div>Provider: {item.provider || "Web search"}</div>
                </div>
              )}
            </dl>
          </aside>
        )}
      </div>

      {/* Bottom attribution & source link */}
      <footer className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-3 text-xs text-zinc-300">
        {hostLabel && <span className="font-medium text-white/90">{hostLabel}</span>}
        {hostLabel && <span className="text-white/30">·</span>}
        <span className="max-w-xl truncate text-zinc-300">{item.title}</span>
        {item.attribution && (
          <>
            <span className="text-white/30">·</span>
            <span className="text-zinc-400">{item.attribution}</span>
          </>
        )}
        <a
          href={item.url || originalUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-indigo-300 hover:bg-white/10 hover:text-indigo-200 transition"
        >
          <span>Source page</span>
          <ExternalLink className="h-3 w-3" />
        </a>
      </footer>
    </div>,
    document.body,
  );
}
