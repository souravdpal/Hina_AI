"use client";

import { useEffect, useRef, useState } from "react";
import {
  Bookmark,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  Search,
  Sparkles,
  ThumbsDown,
} from "lucide-react";
import type { ChatSearchResult, ChatSearchResults } from "@/interface/chat";
import { ProtectedImage } from "./ProtectedImage";
import { VisionLightbox } from "./VisionLightbox";

interface VisionGalleryProps {
  search: ChatSearchResults;
  conversationId?: string;
  initialVisibleCount?: number;
  infiniteScroll?: boolean;
  externalOpenRequest?: { searchId?: string; resultId?: string; index?: number; nonce: number } | null;
  onMoreLikeThis?: (prompt: string) => void;
  onSavedChange?: (savedIds: string[]) => void;
}

export function VisionGallerySkeleton({ count = 8 }: { count?: number }) {
  const heights = ["h-44", "h-60", "h-52", "h-64", "h-48", "h-56", "h-44", "h-60"];
  return (
    <div className="columns-2 gap-2.5 sm:columns-3 lg:columns-4">
      {Array.from({ length: count }).map((_, index) => (
        <div
          key={index}
          className={`mb-2.5 break-inside-avoid overflow-hidden rounded-xl border border-zinc-800/80 bg-zinc-900/90 ${heights[index % heights.length]} animate-pulse`}
        >
          <div className="flex h-full w-full items-end bg-gradient-to-b from-zinc-800/40 to-zinc-900/90 p-2.5">
            <div className="h-2.5 w-2/3 rounded-full bg-zinc-800" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function VisionGallery({
  search,
  conversationId,
  initialVisibleCount = 8,
  infiniteScroll = false,
  externalOpenRequest,
  onMoreLikeThis,
  onSavedChange,
}: VisionGalleryProps) {
  const searchKey = `${search.searchId ?? ""}:${search.query}:${search.results.length}`;
  const [state, setState] = useState(() => ({
    key: searchKey,
    items: search.results,
    visibleCount: initialVisibleCount,
    hasMore: Boolean(search.hasMore),
    activeSearchId: search.searchId,
    rejectedIds: new Set<string>(),
    loadError: "",
  }));

  const current = state.key === searchKey
    ? state
    : {
        key: searchKey,
        items: search.results,
        visibleCount: initialVisibleCount,
        hasMore: Boolean(search.hasMore),
        activeSearchId: search.searchId,
        rejectedIds: new Set<string>(),
        loadError: "",
      };

  const [savedIds, setSavedIds] = useState<Set<string>>(() => new Set(search.savedIds ?? []));
  const [lightboxState, setLightboxState] = useState<{ index: number | null; handledNonce: number }>({
    index: null,
    handledNonce: 0,
  });
  const [loadingMore, setLoadingMore] = useState(false);

  const sentinelRef = useRef<HTMLDivElement>(null);

  const items = current.items;
  const visibleCount = current.visibleCount;
  const hasMore = current.hasMore;
  const activeSearchId = current.activeSearchId;
  const rejectedIds = current.rejectedIds;
  const loadError = current.loadError;

  const visibleList = items.filter((item) => !item.id || !rejectedIds.has(item.id));

  // Derive conversational open request without synchronous setState in useEffect
  const openMatchesSearch = Boolean(
    externalOpenRequest &&
    externalOpenRequest.nonce > lightboxState.handledNonce &&
    (!externalOpenRequest.searchId || !activeSearchId || externalOpenRequest.searchId === activeSearchId),
  );
  const requestedOpenIndex = openMatchesSearch && externalOpenRequest
    ? (typeof externalOpenRequest.index === "number"
        ? externalOpenRequest.index
        : visibleList.findIndex((item) => item.id === externalOpenRequest.resultId))
    : -1;

  const effectiveVisibleCount = requestedOpenIndex >= 0
    ? Math.max(visibleCount, requestedOpenIndex + 1)
    : visibleCount;
  const lightboxIndex = requestedOpenIndex >= 0 && requestedOpenIndex < visibleList.length
    ? requestedOpenIndex
    : lightboxState.index;

  const renderedItems = visibleList.slice(0, effectiveVisibleCount);
  const canRevealLocal = effectiveVisibleCount < visibleList.length;
  const canLoadMore = canRevealLocal || (hasMore && Boolean(activeSearchId));

  const sendFeedback = async (action: "opened" | "saved" | "rejected" | "unsave", item: ChatSearchResult) => {
    if (!item.id) return;
    try {
      const response = await fetch("/api/vision/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          searchId: activeSearchId,
          conversationId,
          resultId: item.id,
          result: item,
        }),
      });
      if (response.ok) {
        const data = (await response.json()) as { savedIds?: string[] };
        if (Array.isArray(data.savedIds)) {
          setSavedIds(new Set(data.savedIds));
          onSavedChange?.(data.savedIds);
        }
      }
    } catch {
      // Feedback persistence is best-effort
    }
  };

  const setLightboxIndex = (index: number | null) => {
    setLightboxState({ index, handledNonce: externalOpenRequest?.nonce ?? lightboxState.handledNonce });
  };

  const handleOpen = (index: number) => {
    const item = visibleList[index];
    setLightboxIndex(index);
    if (item) void sendFeedback("opened", item);
  };

  const handleToggleSave = (item: ChatSearchResult) => {
    if (!item.id) return;
    const currentlySaved = savedIds.has(item.id);
    setSavedIds((prev) => {
      const next = new Set(prev);
      if (currentlySaved) next.delete(item.id!);
      else next.add(item.id!);
      return next;
    });
    void sendFeedback(currentlySaved ? "unsave" : "saved", item);
  };

  const handleReject = (item: ChatSearchResult) => {
    if (!item.id) return;
    setState((prev) => {
      const base = prev.key === searchKey ? prev : current;
      return { ...base, rejectedIds: new Set([...base.rejectedIds, item.id!]) };
    });
    if (visibleList.length <= 1) {
      setLightboxIndex(null);
    } else if (lightboxIndex !== null && lightboxIndex >= visibleList.length - 1) {
      setLightboxIndex(Math.max(0, visibleList.length - 2));
    }
    void sendFeedback("rejected", item);
  };

  const handleLoadMore = async () => {
    if (loadingMore) return;
    if (canRevealLocal) {
      setState((prev) => {
        const base = prev.key === searchKey ? prev : current;
        return { ...base, visibleCount: effectiveVisibleCount + 8 };
      });
      return;
    }
    if (!hasMore || !activeSearchId) return;

    setLoadingMore(true);
    setState((prev) => ({ ...(prev.key === searchKey ? prev : current), loadError: "" }));
    try {
      const response = await fetch("/api/vision/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: search.query,
          conversationId,
          searchId: activeSearchId,
          action: "paginate",
          count: 12,
        }),
      });
      const payload = (await response.json()) as {
        searchId?: string;
        hasMore?: boolean;
        pageResults?: ChatSearchResult[];
        results?: ChatSearchResult[];
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error || "Could not load more images.");
      const nextBatch = payload.pageResults ?? payload.results ?? [];
      setState((prev) => {
        const base = prev.key === searchKey ? prev : current;
        const seen = new Set(base.items.map((i) => i.imageUrl || i.url));
        const uniqueNew = nextBatch.filter((i) => !seen.has(i.imageUrl || i.url));
        return {
          ...base,
          activeSearchId: payload.searchId || base.activeSearchId,
          hasMore: nextBatch.length > 0 ? Boolean(payload.hasMore) : false,
          items: [...base.items, ...uniqueNew],
          visibleCount: base.visibleCount + uniqueNew.length,
        };
      });
    } catch (error) {
      setState((prev) => ({
        ...(prev.key === searchKey ? prev : current),
        loadError: error instanceof Error ? error.message : "Could not load more images.",
      }));
    } finally {
      setLoadingMore(false);
    }
  };

  // Optional infinite scroll trigger
  useEffect(() => {
    if (!infiniteScroll || !canLoadMore || loadingMore) return;
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void handleLoadMore();
        }
      },
      { rootMargin: "160px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  });

  if (!visibleList.length) {
    return (
      <div className="rounded-2xl border border-zinc-800/80 bg-zinc-950 p-6 text-center text-zinc-400">
        <ImageIcon className="mx-auto mb-2 h-6 w-6 text-zinc-600" />
        <p className="text-xs font-medium text-zinc-300">No matching images remain in this gallery.</p>
        <p className="mt-1 text-[11px] text-zinc-500">Try refining the style or searching a broader description.</p>
      </div>
    );
  }

  return (
    <section
      aria-label={`Hina Vision gallery for ${search.query}`}
      className="overflow-hidden rounded-2xl border border-zinc-800/90 bg-zinc-950 text-zinc-100 shadow-lg"
    >
      {/* Editorial gallery header */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-tight text-white">
              <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
              Hina Vision
            </span>
            <span className="text-[11px] text-zinc-500 truncate max-w-[200px] sm:max-w-xs">
              {search.provider}
            </span>
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-xs text-zinc-400">
            <Search className="h-3 w-3 shrink-0 text-zinc-500" />
            <span className="truncate">{search.query}</span>
          </div>
        </div>

        <span className="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
          {visibleList.length} {visibleList.length === 1 ? "result" : "results"}
        </span>
      </header>

      {/* Responsive editorial masonry grid */}
      <div className="p-3 sm:p-3.5">
        <div className="columns-2 gap-2.5 sm:columns-3 lg:columns-4">
          {renderedItems.map((item, index) => {
            const isSaved = Boolean(item.id && savedIds.has(item.id));
            const originalUrl = item.imageUrl || item.thumbnailUrl || item.url;
            const resolution = item.width && item.height ? `${item.width}×${item.height}` : null;
            let host = item.source || "";
            if (!host) {
              try {
                host = new URL(item.url || originalUrl).hostname.replace(/^www\./, "");
              } catch {
                host = "";
              }
            }

            return (
              <figure
                key={`${item.id ?? originalUrl}-${index}`}
                className="group relative mb-2.5 break-inside-avoid overflow-hidden rounded-xl border border-zinc-800/80 bg-zinc-900 transition duration-300 hover:border-zinc-700"
              >
                <div
                  className="relative w-full overflow-hidden bg-zinc-900"
                  style={
                    item.width && item.height
                      ? { aspectRatio: `${item.width} / ${item.height}` }
                      : undefined
                  }
                >
                  <ProtectedImage
                    src={item.thumbnailUrl || item.imageUrl}
                    fallbackSrc={item.imageUrl}
                    referer={item.url}
                    alt={item.title}
                    recoveryQuery={search.query}
                    className={
                      item.width && item.height
                        ? "h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                        : "h-auto w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                    }
                    fallbackClassName="min-h-36 w-full"
                    onImageClick={() => handleOpen(index)}
                  />

                  {/* Top-left index badge */}
                  <span className="pointer-events-none absolute left-2 top-2 z-[2] rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-medium tabular-nums text-white/90 backdrop-blur-xs">
                    {index + 1}
                  </span>

                  {/* Top-right floating editorial actions */}
                  <div className="absolute right-2 top-2 z-[2] flex items-center gap-1 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                    <a
                      href={originalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Open original image"
                      onClick={(event) => event.stopPropagation()}
                      className="rounded-full border border-white/15 bg-black/65 p-1.5 text-white/90 backdrop-blur-xs transition hover:bg-black/90"
                    >
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        handleToggleSave(item);
                      }}
                      title={isSaved ? "Saved" : "Save image"}
                      aria-pressed={isSaved}
                      className={`rounded-full border p-1.5 backdrop-blur-xs transition ${
                        isSaved
                          ? "border-amber-400/50 bg-amber-500/30 text-amber-200"
                          : "border-white/15 bg-black/65 text-white/90 hover:bg-black/90"
                      }`}
                    >
                      <Bookmark className={`h-3 w-3 ${isSaved ? "fill-current" : ""}`} />
                    </button>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        handleReject(item);
                      }}
                      title="Hide / not relevant"
                      className="rounded-full border border-white/15 bg-black/65 p-1.5 text-white/80 backdrop-blur-xs transition hover:border-rose-400/40 hover:bg-rose-500/30 hover:text-rose-200"
                    >
                      <ThumbsDown className="h-3 w-3" />
                    </button>
                  </div>

                  {/* Bottom editorial gradient caption */}
                  <figcaption className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] bg-gradient-to-t from-black/90 via-black/45 to-transparent px-2.5 pb-2 pt-8 opacity-95 transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
                    <p className="truncate text-[11px] font-medium text-white">{item.title}</p>
                    <div className="mt-0.5 flex items-center justify-between gap-2 text-[10px] text-zinc-300/90">
                      <span className="truncate">{host || item.provider || "Source"}</span>
                      {resolution && <span className="shrink-0 font-mono text-zinc-300">{resolution}</span>}
                    </div>
                  </figcaption>
                </div>
              </figure>
            );
          })}
        </div>

        {loadError && (
          <p role="alert" className="mt-2 rounded-xl border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-xs text-rose-300">
            {loadError}
          </p>
        )}

        <div ref={sentinelRef} className="mt-3 flex items-center justify-between gap-3">
          <span className="truncate text-[11px] text-zinc-500">
            {search.spec?.category && search.spec.category !== "general" ? `Category: ${search.spec.category}` : "Aspect-preserved gallery"}
          </span>

          {canLoadMore && (
            <button
              type="button"
              onClick={handleLoadMore}
              disabled={loadingMore}
              className="inline-flex items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-900 px-3.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-800 disabled:opacity-60"
            >
              {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>
                {loadingMore
                  ? "Finding more…"
                  : canRevealLocal
                    ? `Show ${Math.min(8, visibleList.length - visibleCount)} more`
                    : "Load more images"}
              </span>
            </button>
          )}
        </div>
      </div>

      {lightboxIndex !== null && (
        <VisionLightbox
          items={visibleList}
          activeIndex={lightboxIndex}
          savedIds={savedIds}
          onClose={() => setLightboxIndex(null)}
          onNavigate={(nextIdx) => {
            setLightboxIndex(nextIdx);
            const nextItem = visibleList[nextIdx];
            if (nextItem) void sendFeedback("opened", nextItem);
          }}
          onToggleSave={handleToggleSave}
          onReject={handleReject}
          onMoreLikeThis={
            onMoreLikeThis
              ? (_item, idx) => onMoreLikeThis(`More like the ${idx + 1}${idx === 0 ? "st" : idx === 1 ? "nd" : idx === 2 ? "rd" : "th"} one`)
              : undefined
          }
        />
      )}
    </section>
  );
}
