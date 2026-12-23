"use client";

import { useEffect, useRef, useState } from "react";
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  ThumbsDown,
} from "lucide-react";
import type { ChatSearchResult, ChatSearchResults } from "@/interface/chat";
import {
  ratioToCssClass,
  resolveGalleryPresentation,
  type GalleryPresentation,
} from "@/lib/ai/vision/presentation";
import { ProtectedImage } from "./ProtectedImage";
import { VisionLightbox } from "./VisionLightbox";

interface VisionGalleryProps {
  search: ChatSearchResults;
  presentation?: GalleryPresentation | null;
  conversationId?: string;
  initialVisibleCount?: number;
  infiniteScroll?: boolean;
  externalOpenRequest?: { searchId?: string; resultId?: string; index?: number; nonce: number } | null;
  onMoreLikeThis?: (prompt: string) => void;
  onSavedChange?: (savedIds: string[]) => void;
}

function imageKey(value: string) {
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

function similarPerceptualHash(first?: string, second?: string) {
  if (!first || !second || !/^[a-f0-9]{16}$/i.test(first) || !/^[a-f0-9]{16}$/i.test(second)) return false;
  let distance = 0;
  for (let i = 0; i < first.length; i++) {
    let bits = parseInt(first[i], 16) ^ parseInt(second[i], 16);
    while (bits) {
      distance += bits & 1;
      bits >>>= 1;
    }
  }
  return distance <= 6;
}

function cleanCaption(title?: string) {
  if (!title) return "";
  return title
    .replace(/\s*[|\-–—]\s*(?:wallpaper|hd|4k|uhd|free download|pinterest|unsplash|pexels|hdqwalls).*$/i, "")
    .replace(/\b\d{3,4}\s*[x×]\s*\d{3,4}\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function domainOf(url?: string) {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function VisionGallerySkeleton({ count = 4 }: { count?: number }) {
  const isTwoOrFour = count === 2 || count === 4;
  return (
    <div className={isTwoOrFour ? "grid max-w-2xl grid-cols-2 gap-2.5" : "grid grid-cols-2 gap-2.5 sm:grid-cols-3"}>
      {Array.from({ length: count }).map((_, index) => (
        <div
          key={index}
          className="aspect-[16/10] w-full animate-pulse rounded-2xl bg-zinc-200/70 dark:bg-zinc-800/70"
        />
      ))}
    </div>
  );
}

export function VisionGallery({
  search,
  presentation,
  conversationId,
  initialVisibleCount = 8,
  infiniteScroll = false,
  externalOpenRequest,
  onMoreLikeThis,
  onSavedChange,
}: VisionGalleryProps) {
  const searchKey = `${search.searchId ?? ""}:${search.query}:${search.results.length}:${presentation ? JSON.stringify(presentation) : "auto"}`;
  const [state, setState] = useState(() => ({
    key: searchKey,
    items: search.results,
    visibleCount: presentation?.limit ?? initialVisibleCount,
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
        visibleCount: presentation?.limit ?? initialVisibleCount,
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
  const [heroIndex, setHeroIndex] = useState(0);

  const sentinelRef = useRef<HTMLDivElement>(null);
  const carouselRef = useRef<HTMLDivElement>(null);

  const items = current.items;
  const visibleCount = current.visibleCount;
  const hasMore = current.hasMore;
  const activeSearchId = current.activeSearchId;
  const rejectedIds = current.rejectedIds;
  const loadError = current.loadError;

  const visibleList = items.reduce<typeof items>((unique, item) => {
    if (item.id && rejectedIds.has(item.id)) return unique;
    const itemUrl = imageKey(item.imageUrl || item.thumbnailUrl || item.url);
    if (unique.some((prior) =>
      imageKey(prior.imageUrl || prior.thumbnailUrl || prior.url) === itemUrl ||
      similarPerceptualHash(prior.perceptualHash, item.perceptualHash),
    )) return unique;
    unique.push(item);
    return unique;
  }, []);

  const openMatchesSearch = Boolean(
    externalOpenRequest &&
    externalOpenRequest.nonce > lightboxState.handledNonce &&
    (!externalOpenRequest.searchId || !activeSearchId || externalOpenRequest.searchId === activeSearchId),
  );
  const requestedResultIndex = openMatchesSearch && externalOpenRequest?.resultId
    ? visibleList.findIndex((item) => item.id === externalOpenRequest.resultId)
    : -1;
  const requestedOpenIndex = openMatchesSearch && externalOpenRequest
    ? externalOpenRequest.resultId
      ? requestedResultIndex
      : (typeof externalOpenRequest.index === "number" ? externalOpenRequest.index : -1)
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

  const effectivePresentation =
    renderedItems.length === 1 && (!presentation?.layout || presentation.layout === "auto")
      ? { ...presentation, layout: "hero" as const, columns: 1 as const, size: presentation?.size ?? ("large" as const) }
      : presentation;
  const resolved = resolveGalleryPresentation(effectivePresentation, renderedItems);
  const aspectClass = ratioToCssClass(resolved.ratio);

  const isSingle = renderedItems.length === 1;
  const widthClass =
    resolved.size === "compact"
      ? "max-w-lg"
      : resolved.size === "large" || (isSingle && resolved.ratio === "16:9")
        ? "max-w-3xl"
        : "max-w-2xl";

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
      // Best-effort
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
        const seen = new Set(base.items.map((i) => imageKey(i.imageUrl || i.thumbnailUrl || i.url)));
        const seenHashes = base.items.map((item) => item.perceptualHash).filter((hash): hash is string => Boolean(hash));
        const uniqueNew = nextBatch.filter((i) => {
          const key = imageKey(i.imageUrl || i.thumbnailUrl || i.url);
          if (seen.has(key) || seenHashes.some((hash) => similarPerceptualHash(hash, i.perceptualHash))) return false;
          seen.add(key);
          if (i.perceptualHash) seenHashes.push(i.perceptualHash);
          return true;
        });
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

  const scrollCarousel = (dir: -1 | 1) => {
    const el = carouselRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(260, Math.round(el.clientWidth * 0.72)), behavior: "smooth" });
  };

  if (!visibleList.length) {
    return (
      <div className="rounded-2xl bg-zinc-100/80 p-6 text-center text-zinc-500 dark:bg-zinc-900/60 dark:text-zinc-400">
        <ImageIcon className="mx-auto mb-2 h-5 w-5 opacity-60" />
        <p className="text-xs font-medium">No matching images remain.</p>
      </div>
    );
  }

  const renderCard = (item: ChatSearchResult, index: number, customClassName?: string, useNaturalRatio = false) => {
    const isSaved = Boolean(item.id && savedIds.has(item.id));
    const originalUrl = item.imageUrl || item.thumbnailUrl || item.url;
    const caption = cleanCaption(item.title);
    const domain = domainOf(item.url);

    return (
      <figure
        key={`${item.id ?? originalUrl}-${index}`}
        className={`group flex flex-col ${customClassName ?? ""}`}
      >
        <div
          className={`relative w-full overflow-hidden rounded-2xl bg-zinc-100 dark:bg-zinc-900 ${
            useNaturalRatio ? "" : aspectClass
          }`}
          style={
            useNaturalRatio
              ? { aspectRatio: item.width && item.height ? `${item.width} / ${item.height}` : "4 / 5" }
              : undefined
          }
        >
          <ProtectedImage
            src={item.thumbnailUrl || item.imageUrl}
            fallbackSrc={item.imageUrl}
            referer={item.url}
            alt={item.title}
            recoveryQuery={search.query}
            loading={index < 3 ? "eager" : "lazy"}
            className="h-full w-full object-cover object-top transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
            fallbackClassName="h-full min-h-40 w-full"
            onImageClick={() => handleOpen(index)}
          />

          {/* Liquid hover-only glass controls */}
          <div className="absolute right-2.5 top-2.5 z-[2] hidden items-center gap-1 group-hover:flex group-focus-within:flex">
            <a
              href={originalUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="Open original image"
              onClick={(event) => event.stopPropagation()}
              className="rounded-full bg-black/55 p-1.5 text-white/95 backdrop-blur-md transition hover:bg-black/80"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                handleToggleSave(item);
              }}
              title={isSaved ? "Saved" : "Save image"}
              aria-pressed={isSaved}
              className={`rounded-full p-1.5 backdrop-blur-md transition ${
                isSaved
                  ? "bg-amber-500/80 text-white"
                  : "bg-black/55 text-white/95 hover:bg-black/80"
              }`}
            >
              <Bookmark className={`h-3.5 w-3.5 ${isSaved ? "fill-current" : ""}`} />
            </button>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                handleReject(item);
              }}
              title="Hide image"
              className="rounded-full bg-black/55 p-1.5 text-white/90 backdrop-blur-md transition hover:bg-rose-600/80"
            >
              <ThumbsDown className="h-3.5 w-3.5" />
            </button>
          </div>

          {resolved.captions === "overlay" && caption && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-3 pb-2.5 pt-8">
              <p className="truncate text-[12px] font-medium text-white/95">{caption}</p>
            </div>
          )}
        </div>

        {resolved.captions === "below" && (caption || domain) && (
          <figcaption className="mt-1.5 flex items-center justify-between gap-2 px-0.5">
            <p className="truncate text-[12px] font-medium text-zinc-700 dark:text-zinc-300">
              {caption || domain}
            </p>
          </figcaption>
        )}
      </figure>
    );
  };

  const gridColsClass =
    resolved.columns === 1
      ? "grid grid-cols-1 gap-3"
      : resolved.columns === 2
        ? "grid grid-cols-2 gap-2.5 sm:gap-3"
        : resolved.columns === 4
          ? "grid grid-cols-2 gap-2.5 sm:grid-cols-4"
          : "grid grid-cols-2 gap-2.5 sm:grid-cols-3";
  const explicitGridColumns = presentation?.columns
    ? { gridTemplateColumns: `repeat(${resolved.columns}, minmax(0, 1fr))` }
    : undefined;

  return (
    <section aria-label={`Images for ${search.query}`} className={`w-full ${widthClass}`}>
      {resolved.title && (
        <p className="mb-2 text-[12px] font-medium tracking-wide text-zinc-500 dark:text-zinc-400">
          {resolved.title}
        </p>
      )}

      {resolved.layout === "hero" ? (() => {
        const heroPool = renderedItems;
        const safeHeroIdx = Math.min(heroIndex, Math.max(0, heroPool.length - 1));
        const heroItem = heroPool[safeHeroIdx];
        const heroSaved = Boolean(heroItem.id && savedIds.has(heroItem.id));
        const heroOriginal = heroItem.imageUrl || heroItem.thumbnailUrl || heroItem.url;
        const heroCaption = cleanCaption(heroItem.title);
        const heroRes = heroItem.width && heroItem.height ? `${heroItem.width} × ${heroItem.height}` : "";
        return (
          <div className="space-y-3">
            {/* Liquid glassmorphic hero frame */}
            <div className="group relative rounded-[28px] bg-white/55 p-1.5 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.45)] ring-1 ring-black/10 backdrop-blur-2xl dark:bg-white/[0.045] dark:ring-white/15">
              <div className={`relative w-full overflow-hidden rounded-[22px] bg-zinc-200/70 dark:bg-zinc-900 ${aspectClass}`}>
                <ProtectedImage
                  src={heroItem.imageUrl || heroItem.thumbnailUrl}
                  fallbackSrc={heroItem.thumbnailUrl}
                  referer={heroItem.url}
                  alt={heroItem.title}
                  recoveryQuery={search.query}
                  loading="eager"
                  className="h-full w-full object-cover object-top transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.02]"
                  fallbackClassName="h-full min-h-64 w-full"
                  onImageClick={() => handleOpen(safeHeroIdx)}
                />

                {/* Top-right frosted glass actions */}
                <div className="absolute right-3 top-3 z-[2] flex items-center gap-1.5">
                  <a
                    href={heroOriginal}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open full resolution"
                    onClick={(event) => event.stopPropagation()}
                    className="rounded-full bg-black/45 p-2 text-white/95 ring-1 ring-white/20 backdrop-blur-xl transition hover:bg-black/70"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      handleToggleSave(heroItem);
                    }}
                    title={heroSaved ? "Saved" : "Save image"}
                    aria-pressed={heroSaved}
                    className={`rounded-full p-2 ring-1 backdrop-blur-xl transition ${
                      heroSaved
                        ? "bg-amber-500/80 text-white ring-amber-300/40"
                        : "bg-black/45 text-white/95 ring-white/20 hover:bg-black/70"
                    }`}
                  >
                    <Bookmark className={`h-3.5 w-3.5 ${heroSaved ? "fill-current" : ""}`} />
                  </button>
                </div>

                {/* Bottom frosted caption + resolution pill */}
                {resolved.captions === "overlay" && (heroCaption || heroRes) && (
                  <div className="pointer-events-none absolute inset-x-3 bottom-3 flex items-end justify-between gap-2">
                    {heroCaption && (
                      <span className="max-w-[75%] truncate rounded-full bg-black/40 px-3.5 py-1.5 text-[12px] font-medium text-white/95 ring-1 ring-white/15 backdrop-blur-xl">
                        {heroCaption}
                      </span>
                    )}
                    {heroRes && (
                      <span className="shrink-0 rounded-full bg-black/40 px-2.5 py-1 text-[11px] font-medium tabular-nums text-white/85 ring-1 ring-white/15 backdrop-blur-xl">
                        {heroRes}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {resolved.captions === "below" && (heroCaption || domainOf(heroItem.url)) && (
              <figcaption className="flex items-center justify-between gap-2 px-0.5">
                <p className="truncate text-[12px] font-medium text-zinc-700 dark:text-zinc-300">
                  {heroCaption || domainOf(heroItem.url)}
                </p>
              </figcaption>
            )}

            {renderedItems.length > 1 && (
              <div className="flex gap-2.5 overflow-x-auto px-2 pb-1 pt-0.5 hina-no-scrollbar hina-edge-fade-x">
                {renderedItems.map((item, idx) => {
                  const active = idx === safeHeroIdx;
                  return (
                    <button
                      key={`${item.id ?? item.url}-thumb-${idx}`}
                      type="button"
                      onClick={() => setHeroIndex(idx)}
                      className={`group relative h-16 w-24 shrink-0 overflow-hidden rounded-2xl transition-all duration-200 ${
                        active
                          ? "scale-[1.03] ring-2 ring-white/90 shadow-[0_8px_22px_-6px_rgba(0,0,0,0.55)]"
                          : "opacity-65 ring-1 ring-black/10 hover:scale-[1.02] hover:opacity-100 dark:ring-white/12"
                      }`}
                    >
                      <ProtectedImage openOnClick={false}
                        src={item.thumbnailUrl || item.imageUrl}
                        fallbackSrc={item.imageUrl}
                        referer={item.url}
                        alt={item.title}
                        recoveryQuery={search.query}
                        loading="lazy"
                        className="h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-105"
                        fallbackClassName="h-full w-full"
                      />
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })() : resolved.layout === "carousel" ? (
        <div className="group/carousel relative">
          <div
            ref={carouselRef}
            className="flex snap-x snap-mandatory gap-2.5 overflow-x-auto pb-1.5 scroll-smooth chat-scroll"
          >
            {renderedItems.map((item, index) =>
              renderCard(
                item,
                index,
                resolved.columns === 1
                  ? "w-[92%] shrink-0 snap-start sm:w-[80%]"
                  : resolved.columns === 3
                    ? "w-[54%] shrink-0 snap-start sm:w-[31%]"
                    : resolved.columns === 4
                      ? "w-[45%] shrink-0 snap-start sm:w-[23%]"
                      : "w-[68%] shrink-0 snap-start sm:w-[44%]",
              ),
            )}
          </div>
          {renderedItems.length > 2 && (
            <>
              <button
                type="button"
                aria-label="Scroll left"
                onClick={() => scrollCarousel(-1)}
                className="absolute left-2 top-[42%] z-[3] hidden -translate-y-1/2 rounded-full bg-black/55 p-2 text-white backdrop-blur-md transition hover:bg-black/80 group-hover/carousel:flex"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label="Scroll right"
                onClick={() => scrollCarousel(1)}
                className="absolute right-2 top-[42%] z-[3] hidden -translate-y-1/2 rounded-full bg-black/55 p-2 text-white backdrop-blur-md transition hover:bg-black/80 group-hover/carousel:flex"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </>
          )}
        </div>
      ) : resolved.layout === "masonry" ? (
        <div className="gap-2.5 space-y-2.5" style={{ columnCount: resolved.columns }}>
          {renderedItems.map((item, index) =>
            renderCard(item, index, "mb-2.5 inline-block w-full break-inside-avoid", true),
          )}
        </div>
      ) : (
        <div className={gridColsClass} style={explicitGridColumns}>
          {renderedItems.map((item, index) => renderCard(item, index))}
        </div>
      )}

      {loadError && (
        <p role="alert" className="mt-2 rounded-xl bg-rose-500/10 px-3 py-2 text-xs text-rose-500 dark:text-rose-300">
          {loadError}
        </p>
      )}

      {canLoadMore && (
        <div ref={sentinelRef} className="mt-2.5 flex justify-end">
          <button
            type="button"
            onClick={handleLoadMore}
            disabled={loadingMore}
            className="inline-flex items-center gap-1.5 rounded-full bg-zinc-100 px-3.5 py-1.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-200 disabled:opacity-60 dark:bg-zinc-800/80 dark:text-zinc-200 dark:hover:bg-zinc-700/80"
          >
            {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>
              {loadingMore
                ? "Finding more…"
                : canRevealLocal
                  ? `Show ${Math.min(8, visibleList.length - visibleCount)} more`
                  : "More images"}
            </span>
          </button>
        </div>
      )}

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
              ? (_item, idx) =>
                  onMoreLikeThis(
                    `More like the ${idx + 1}${idx === 0 ? "st" : idx === 1 ? "nd" : idx === 2 ? "rd" : "th"} one`,
                  )
              : undefined
          }
        />
      )}
    </section>
  );
}
