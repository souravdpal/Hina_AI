"use client";

import { useEffect, useState } from "react";
import { Bookmark, ExternalLink, Image as ImageIcon, Loader2, Search, Sparkles, Trash2, X } from "lucide-react";
import type { ChatSearchResult, ChatSearchResults } from "@/interface/chat";
import type { SearchKind, SearchResponse } from "@/lib/ai/search";
import { extractYouTubeId } from "./LinkArtifacts";
import { VisionGallery, VisionGallerySkeleton } from "./VisionGallery";

interface SearchPanelProps {
  open: boolean;
  initialQuery: string;
  onClose: () => void;
}

type SearchPanelTab = SearchKind | "saved";

export function SearchPanel({ open, initialQuery, onClose }: SearchPanelProps) {
  const [query, setQuery] = useState(initialQuery);
  const [tab, setTab] = useState<SearchPanelTab>("images");
  const [imageCount, setImageCount] = useState(24);
  const [data, setData] = useState<SearchResponse | null>(null);
  const [savedItems, setSavedItems] = useState<ChatSearchResult[]>([]);
  const [savedBusy, setSavedBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const loadSavedImages = async () => {
    setSavedBusy(true);
    setError("");
    try {
      const res = await fetch("/api/vision/feedback", { cache: "no-store" });
      if (!res.ok) throw new Error("Could not load saved images.");
      const payload = (await res.json()) as { saved?: Array<{ result: ChatSearchResult }> };
      setSavedItems((payload.saved ?? []).map((entry) => entry.result));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load saved images.");
    } finally {
      setSavedBusy(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [open, busy, onClose]);

  if (!open) return null;

  const runSearch = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!query.trim() || busy) return;
    const activeKind: SearchKind = tab === "web" ? "web" : "images";
    if (tab === "saved") setTab("images");
    setBusy(true);
    setError("");
    setNotice("");
    setData(null);

    const imageRange = query.match(/\b(\d{1,3})\s*(?:-|to)\s*(\d{1,3})\s+images?\b/i);
    const imageNumber = query.match(/\b(\d{1,3})\s+images?\b/i);
    const requestedCount = imageRange
      ? Math.min(90, Math.max(Number(imageRange[1]), Number(imageRange[2])))
      : imageNumber
        ? Math.min(90, Number(imageNumber[1]))
        : imageCount;

    try {
      const response = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: query.trim(),
          kind: activeKind,
          count: activeKind === "images" ? requestedCount : undefined,
          searchId: activeKind === "images" ? data?.searchId : undefined,
        }),
      });
      const result = (await response.json()) as SearchResponse & { error?: string };
      if (!response.ok) throw new Error(result.error || "Search failed.");
      setData(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Search failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleClearHistory = async () => {
    if (clearing) return;
    setClearing(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/vision/history", { method: "DELETE" });
      if (!response.ok) throw new Error("Could not clear image history.");
      setData(null);
      setNotice("Cleared stored image-search sessions and feedback preferences.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not clear image history.");
    } finally {
      setClearing(false);
    }
  };

  const imageSearchPayload: ChatSearchResults | null = data && (tab === "images" || (tab === "web" && data.imageResults?.length))
    ? {
        query: tab === "web" ? data.imageQuery || data.query : data.query,
        kind: "images",
        provider: tab === "web" ? data.imageProvider || data.provider : data.provider,
        searchId: tab === "web" ? data.imageSearchId : data.searchId,
        page: data.page,
        hasMore: tab === "web" ? data.imageHasMore : data.hasMore,
        savedIds: tab === "web" ? data.imageSavedIds : data.savedIds,
        providerStats: tab === "web" ? data.imageProviderStats : data.providerStats,
        spec: tab === "web" ? data.imageSpec : data.spec,
        results: (tab === "web" ? data.imageResults ?? [] : data.results) as ChatSearchResult[],
      }
    : null;

  const savedGalleryPayload: ChatSearchResults = {
    query: "Saved images",
    kind: "images",
    provider: "Personal collection",
    savedIds: savedItems.map((item) => item.id).filter((id): id is string => Boolean(id)),
    results: savedItems,
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="search-panel-title" className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <button type="button" aria-label="Close search" onClick={onClose} className="fixed inset-0 cursor-default bg-black/65 backdrop-blur-sm" />
      <section className="relative z-10 flex max-h-[94dvh] w-full max-w-5xl flex-col overflow-hidden rounded-t-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-950 sm:rounded-2xl">
        <header className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800 sm:px-5">
          <div>
            <h2 id="search-panel-title" className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              <Sparkles className="h-4 w-4 text-emerald-500" />
              Dione Vision &amp; Web Search
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500">
              Context-aware multi-provider image retrieval, quality ranking, and saved collection
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleClearHistory}
              disabled={clearing}
              title="Clear stored image search history and ranking feedback"
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-[11px] font-medium text-zinc-600 transition hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-900"
            >
              {clearing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
              <span className="hidden sm:inline">Clear history</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close search"
              className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 px-4 py-2.5 dark:border-zinc-800 sm:px-5">
          {([
            { id: "images", label: "Images", icon: ImageIcon },
            { id: "web", label: "Web", icon: Search },
            { id: "saved", label: "Saved", icon: Bookmark },
          ] as const).map((option) => {
            const Icon = option.icon;
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => {
                  setTab(option.id);
                  setError("");
                  setNotice("");
                  if (option.id === "saved") void loadSavedImages();
                  else setData(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  tab === option.id
                    ? "bg-emerald-600 text-white"
                    : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {option.label}
              </button>
            );
          })}

          {data?.providerStats?.length ? (
            <div className="ml-auto hidden items-center gap-1.5 text-[11px] text-zinc-400 md:flex">
              {data.providerStats.map((provider) => (
                <span
                  key={provider.id}
                  className={`rounded-full border px-2 py-0.5 ${
                    provider.ok
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-500 dark:text-emerald-300"
                      : "border-rose-500/30 bg-rose-500/10 text-rose-400"
                  }`}
                  title={provider.error || `${provider.count} candidates in ${provider.durationMs}ms`}
                >
                  {provider.name} ({provider.ok ? provider.count : "err"})
                </span>
              ))}
            </div>
          ) : (
            <span className="ml-auto text-[11px] text-zinc-400">
              {tab === "images" ? "Multi-provider Vision pipeline" : tab === "saved" ? "Your bookmarked photos" : "Web + related images"}
            </span>
          )}
        </div>

        {tab !== "saved" && (
          <form onSubmit={runSearch} className="flex gap-2 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800 sm:px-5">
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={tab === "images" ? "Describe images to find (e.g. Emilia Clarke candid portrait)…" : "Search the web…"}
              maxLength={256}
              className="min-w-0 flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />
            {tab === "images" && (
              <label className="flex items-center gap-1.5 text-[11px] text-zinc-500">
                Count
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={imageCount}
                  onChange={(event) => setImageCount(Math.min(90, Math.max(1, Number(event.target.value) || 1)))}
                  className="w-14 rounded-lg border border-zinc-200 bg-white px-2 py-2.5 text-center text-xs text-zinc-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
              </label>
            )}
            <button
              type="submit"
              disabled={busy || !query.trim()}
              className="inline-flex items-center gap-2 rounded-xl bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50 dark:bg-white dark:text-zinc-900"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              <span className="hidden sm:inline">Search</span>
            </button>
          </form>
        )}

        <div className="min-h-60 flex-1 overflow-y-auto p-4 chat-scroll sm:p-5">
          {notice && (
            <p className="mb-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-600 dark:text-emerald-300">
              {notice}
            </p>
          )}
          {error && (
            <p role="alert" className="mb-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/20 dark:text-rose-300">
              {error}
            </p>
          )}

          {tab === "saved" ? (
            savedBusy ? (
              <VisionGallerySkeleton count={8} />
            ) : savedItems.length ? (
              <VisionGallery
                search={savedGalleryPayload}
                initialVisibleCount={24}
                onSavedChange={(nextIds) => {
                  const idSet = new Set(nextIds);
                  setSavedItems((prev) => prev.filter((item) => !item.id || idSet.has(item.id)));
                }}
              />
            ) : (
              <div className="py-16 text-center text-zinc-500">
                <Bookmark className="mx-auto mb-2 h-6 w-6 opacity-40" />
                <p className="text-sm font-medium">No saved images yet.</p>
                <p className="mt-1 text-xs text-zinc-400">Bookmark images from any Dione Vision gallery to keep them here.</p>
              </div>
            )
          ) : (
            <>
              {busy && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-xs text-zinc-500">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-500" />
                    <span>{tab === "images" ? "Querying providers, validating dimensions, and ranking…" : "Searching the web…"}</span>
                  </div>
                  {tab === "images" && <VisionGallerySkeleton count={8} />}
                </div>
              )}

              {!busy && data && tab === "images" && data.results.length === 0 && (
                <div className="py-12 text-center text-sm text-zinc-500">
                  No matching images passed quality and relevance checks.
                </div>
              )}

              {!busy && tab === "images" && imageSearchPayload && imageSearchPayload.results.length > 0 && (
                <VisionGallery
                  search={imageSearchPayload}
                  initialVisibleCount={16}
                  infiniteScroll
                  onMoreLikeThis={(prompt) => {
                    setQuery(prompt);
                  }}
                />
              )}

              {!busy && tab === "web" && data && (
                <>
                  {data.results.length === 0 ? (
                    <p className="py-12 text-center text-sm text-zinc-500">No results found.</p>
                  ) : (
                    <div className="space-y-3">
                      <p className="text-xs text-zinc-400">
                        {data.results.length} results · {data.provider}
                      </p>
                      {data.results.map((item, index) => (
                        <article key={`${item.url}-${index}`} className="rounded-xl border border-zinc-200 p-3.5 dark:border-zinc-800">
                          {extractYouTubeId(item.url) ? (
                            <iframe
                              src={`https://www.youtube-nocookie.com/embed/${extractYouTubeId(item.url)}`}
                              title={item.title}
                              loading="lazy"
                              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                              allowFullScreen
                              className="mb-3 aspect-video w-full max-w-xl rounded-lg border-0 bg-black"
                            />
                          ) : null}
                          <a href={item.url} target="_blank" rel="noreferrer" className="group inline-flex items-start gap-1.5 text-sm font-semibold text-indigo-600 hover:underline dark:text-indigo-300">
                            {item.title}
                            <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 opacity-60" />
                          </a>
                          <p className="mt-1 break-all text-[11px] text-emerald-700 dark:text-emerald-400">{item.url}</p>
                          {item.content && <p className="mt-2 line-clamp-4 text-sm leading-relaxed text-zinc-600 dark:text-zinc-300">{item.content}</p>}
                        </article>
                      ))}
                    </div>
                  )}

                  {imageSearchPayload && imageSearchPayload.results.length > 0 && (
                    <div className="mt-6">
                      <VisionGallery search={imageSearchPayload} initialVisibleCount={8} />
                    </div>
                  )}
                  {!data.imageResults?.length && data.imageError && (
                    <p className="mt-4 rounded-lg bg-zinc-100 p-2.5 text-xs text-zinc-500 dark:bg-zinc-800">
                      Image results unavailable: {data.imageError}
                    </p>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
