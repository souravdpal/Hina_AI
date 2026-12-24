"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, ListVideo, Loader2, Play, Plus, RefreshCw, Search, X } from "lucide-react";
import type { SkillGuiArtifact } from "@/interface/chat";
import { LocalPlayer } from "./LocalPlayer";

type FeedType =
  | "recommended"
  | "subs"
  | "history"
  | "watchlater"
  | "liked"
  | "playlists"
  | "search"
  | "playlist";

interface FeedItem {
  kind?: "video" | "playlist";
  videoId: string;
  playlistId?: string;
  title: string;
  channel: string;
  duration: string;
  viewCount: number;
  itemCount?: number;
  thumb: string;
  url: string;
}

const FEED_TABS: { id: Exclude<FeedType, "search" | "playlist">; label: string }[] = [
  { id: "recommended", label: "For You" },
  { id: "subs", label: "Subs" },
  { id: "history", label: "History" },
  { id: "watchlater", label: "Later" },
  { id: "liked", label: "Liked" },
  { id: "playlists", label: "Playlists" },
];

const CUSTOM_FEEDS_KEY = "hina_yt_custom_feeds_v1";

function fmtViews(n: number): string {
  if (!n) return "";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M views`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K views`;
  return `${n} views`;
}

function extractPlayerArtifact(rawText: string, fallbackUrl: string, title: string): SkillGuiArtifact | null {
  const lines = rawText.split("\n");
  for (const line of lines) {
    const trimmed = line.replace(/^data:\s*/, "").trim();
    if (!trimmed || trimmed === "[DONE]") continue;
    try {
      const obj = JSON.parse(trimmed);
      const candidates = [
        obj?.artifact,
        obj?.guiArtifact,
        ...(Array.isArray(obj?.artifacts) ? obj.artifacts : []),
        ...(Array.isArray(obj?.guiArtifacts) ? obj.guiArtifacts : []),
        ...(Array.isArray(obj?.result?.artifacts) ? obj.result.artifacts : []),
      ];
      for (const c of candidates) {
        if (c && (c.kind === "player" || c.kind === "video") && (c.url || c.sourceUrl || c.sessionId)) {
          return { ...c, sourceUrl: c.sourceUrl || fallbackUrl, label: c.label || title };
        }
      }
      if (obj?.type === "artifact" && obj?.artifact?.kind === "player") {
        return { ...obj.artifact, sourceUrl: obj.artifact.sourceUrl || fallbackUrl, label: obj.artifact.label || title };
      }
    } catch {
      // ignore non-JSON SSE lines
    }
  }
  return null;
}

export function YouTubeFeedCard({
  initialFeed = "recommended",
  onClose,
}: {
  initialFeed?: "recommended" | "subs" | "history" | "watchlater" | "liked" | "playlists";
  onClose?: () => void;
}) {
  const [feed, setFeed] = useState<FeedType>(initialFeed);
  const [lastTab, setLastTab] = useState<Exclude<FeedType, "search" | "playlist">>(initialFeed);
  const [items, setItems] = useState<FeedItem[]>([]);
  const [browser, setBrowser] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState("");

  // Search & Custom feeds state
  const [queryInput, setQueryInput] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [searchType, setSearchType] = useState<"videos" | "playlists">("videos");
  const [sortMode, setSortMode] = useState<"relevance" | "latest">("relevance");
  const [customFeeds, setCustomFeeds] = useState<string[]>([]);
  const [addingCustom, setAddingCustom] = useState(false);
  const [customDraft, setCustomDraft] = useState("");

  // Playlist view state
  const [activePlaylist, setActivePlaylist] = useState<{ id: string; title: string } | null>(null);

  // Watch view state
  const [playingItem, setPlayingItem] = useState<FeedItem | null>(null);
  const [mixQueue, setMixQueue] = useState<FeedItem[]>([]);
  const [playerArtifact, setPlayerArtifact] = useState<SkillGuiArtifact | null>(null);
  const [playLoadingId, setPlayLoadingId] = useState("");
  const [playError, setPlayError] = useState("");

  useEffect(() => {
    try {
      const raw = localStorage.getItem(CUSTOM_FEEDS_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        setCustomFeeds(parsed.filter((s): s is string => typeof s === "string" && s.trim().length > 0).slice(0, 10));
      }
    } catch {
      // ignore corrupted storage
    }
  }, []);

  const saveCustomFeeds = (next: string[]) => {
    setCustomFeeds(next);
    try {
      localStorage.setItem(CUSTOM_FEEDS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  };

  const addCustomFeed = () => {
    const label = customDraft.trim().slice(0, 40);
    if (!label) return;
    if (!customFeeds.some((c) => c.toLowerCase() === label.toLowerCase())) {
      saveCustomFeeds([...customFeeds, label].slice(0, 10));
    }
    setCustomDraft("");
    setAddingCustom(false);
    setQueryInput(label);
    setActiveQuery(label);
    setSearchType("videos");
    setActivePlaylist(null);
    setFeed("search");
  };

  const removeCustomFeed = (label: string) => {
    saveCustomFeeds(customFeeds.filter((c) => c !== label));
  };

  const loadFeed = async (
    target: FeedType,
    opts: {
      refresh?: boolean;
      append?: boolean;
      query?: string;
      sType?: "videos" | "playlists";
      sort?: "relevance" | "latest";
      playlistId?: string;
    } = {}
  ) => {
    const { refresh = false, append = false, query = activeQuery, sType = searchType, sort = sortMode, playlistId = activePlaylist?.id } = opts;
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError("");
    try {
      const nextOffset = append ? items.length : 0;
      const res = await fetch("/api/youtube/feed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          feed: target,
          query: target === "search" ? query : "",
          searchType: sType,
          sort,
          playlistId: target === "playlist" ? playlistId : "",
          limit: 12,
          offset: nextOffset,
          refresh,
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        if (!append) {
          setError(data.error || "Could not load your YouTube feed.");
          setItems([]);
        }
        setHasMore(false);
      } else {
        const incoming: FeedItem[] = data.items || [];
        if (append) {
          setItems((prev) => {
            const seen = new Set(prev.map((x) => x.videoId));
            return [...prev, ...incoming.filter((x) => !seen.has(x.videoId))];
          });
        } else {
          setItems(incoming);
        }
        setHasMore(Boolean(data.hasMore));
        setBrowser(data.browser || "");
      }
    } catch (err) {
      if (!append) setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (feed === "search" && !activeQuery.trim()) return;
    if (feed === "playlist" && !activePlaylist?.id) return;
    void loadFeed(feed, {
      query: activeQuery,
      sType: searchType,
      sort: sortMode,
      playlistId: activePlaylist?.id,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feed, activeQuery, searchType, sortMode, activePlaylist?.id]);

  const submitSearch = (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = queryInput.trim();
    if (!q) {
      setActiveQuery("");
      setActivePlaylist(null);
      setFeed(lastTab);
      return;
    }
    setActivePlaylist(null);
    if (feed === "search" && activeQuery === q) {
      void loadFeed("search", { query: q, sType: searchType, sort: sortMode });
    } else {
      setActiveQuery(q);
      setFeed("search");
    }
  };

  const selectTab = (tabId: Exclude<FeedType, "search" | "playlist">) => {
    setLastTab(tabId);
    setActivePlaylist(null);
    setActiveQuery("");
    setQueryInput("");
    setFeed(tabId);
  };

  const handleCardClick = async (item: FeedItem) => {
    if (item.kind === "playlist" || item.playlistId) {
      setActivePlaylist({ id: item.playlistId || item.videoId, title: item.title });
      setFeed("playlist");
      return;
    }
    setPlayLoadingId(item.videoId);
    setPlayError("");
    setPlayingItem(item);
    setPlayerArtifact(null);
    setMixQueue([]);
    if (!activePlaylist && /^Mix\s*-\s*/i.test(item.title) && item.videoId.length === 11) {
      fetch("/api/youtube/feed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          feed: "playlist",
          playlistId: `RD${item.videoId}`,
          limit: 15,
        }),
      })
        .then((r) => r.json())
        .then((data) => {
          if (data?.ok && Array.isArray(data.items) && data.items.length > 0) {
            setMixQueue(data.items);
          }
        })
        .catch(() => {});
    }
    try {
      const res = await fetch("/api/skills/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          skillId: "player",
          functionName: "play_video",
          arguments: { url: item.url },
        }),
      });
      const raw = await res.text();
      const found = extractPlayerArtifact(raw, item.url, item.title);
      setPlayerArtifact(
        found || {
          kind: "player",
          sourceUrl: item.url,
          label: item.title,
        }
      );
    } catch (err) {
      setPlayError(err instanceof Error ? err.message : "Could not start player.");
    } finally {
      setPlayLoadingId("");
    }
  };

  const upNextSource = mixQueue.length > 0 ? mixQueue : items;
  const upNext = playingItem
    ? upNextSource.filter((i) => i.kind !== "playlist" && i.videoId !== playingItem.videoId)
    : [];

  return (
    <div className="my-2 w-full overflow-hidden rounded-2xl border border-white/10 bg-[#0d0d16]/85 shadow-[0_12px_40px_rgba(0,0,0,0.4)] backdrop-blur-xl">
      {/* Row 1: Tabs / Back Header + Actions */}
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-3 py-2">
        {playingItem ? (
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setPlayingItem(null);
                setPlayerArtifact(null);
                setPlayError("");
                setMixQueue([]);
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/[0.08] px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-white/15"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {activePlaylist ? "Playlist" : "Feed"}
            </button>
            <span className="truncate text-[12px] font-medium text-white/90">{playingItem.title}</span>
          </div>
        ) : activePlaylist ? (
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setActivePlaylist(null);
                setFeed(activeQuery ? "search" : lastTab);
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/[0.08] px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-white/15"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back
            </button>
            <ListVideo className="h-3.5 w-3.5 shrink-0 text-violet-300" />
            <span className="truncate text-[12px] font-medium text-white/90">{activePlaylist.title}</span>
          </div>
        ) : (
          <div className="hina-no-scrollbar flex items-center gap-1 overflow-x-auto">
            {FEED_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => selectTab(t.id)}
                className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[11px] font-medium transition ${
                  feed === t.id ? "bg-violet-500/35 text-white" : "text-white/55 hover:bg-white/[0.06] hover:text-white"
                }`}
              >
                {t.label}
              </button>
            ))}

            {customFeeds.map((label) => {
              const isActive = feed === "search" && activeQuery.toLowerCase() === label.toLowerCase();
              return (
                <div
                  key={label}
                  className={`group inline-flex shrink-0 items-center gap-1 rounded-full pl-2.5 pr-1.5 py-1 text-[11px] font-medium transition ${
                    isActive ? "bg-cyan-500/30 text-white" : "bg-white/[0.04] text-white/65 hover:bg-white/[0.08] hover:text-white"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setQueryInput(label);
                      setActiveQuery(label);
                      setSearchType("videos");
                      setFeed("search");
                    }}
                    className="whitespace-nowrap"
                  >
                    {label}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeCustomFeed(label)}
                    title={`Remove ${label}`}
                    className="rounded-full p-0.5 text-white/40 transition hover:bg-white/15 hover:text-white"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              );
            })}

            {addingCustom ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  addCustomFeed();
                }}
                className="flex shrink-0 items-center gap-1 rounded-full border border-white/15 bg-white/[0.06] px-2 py-0.5"
              >
                <input
                  value={customDraft}
                  onChange={(e) => setCustomDraft(e.target.value)}
                  placeholder="Topic..."
                  autoFocus
                  className="w-20 bg-transparent text-[11px] text-white placeholder:text-white/40 focus:outline-none"
                />
                <button type="submit" className="text-[10px] font-medium text-violet-300 hover:text-white">
                  Add
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddingCustom(false);
                    setCustomDraft("");
                  }}
                  className="text-white/40 hover:text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setAddingCustom(true)}
                title="Add custom topic feed"
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-dashed border-white/15 px-2.5 py-1 text-[10px] font-medium text-white/55 transition hover:border-violet-400/50 hover:text-white"
              >
                <Plus className="h-3 w-3" /> Custom
              </button>
            )}
          </div>
        )}

        <div className="flex shrink-0 items-center gap-1.5">
          {browser && (
            <span className="hidden rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300 sm:inline">
              {browser.split("+")[0]} · live
            </span>
          )}
          {!playingItem && (
            <button
              type="button"
              onClick={() => void loadFeed(feed, { refresh: true })}
              disabled={loading}
              title="Refresh cookies & feed"
              className="grid h-7 w-7 place-items-center rounded-full bg-white/[0.06] text-white/65 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="grid h-7 w-7 place-items-center rounded-full bg-white/[0.06] text-white/65 transition hover:bg-rose-500/20 hover:text-rose-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Row 2: Live Search Bar (hidden during Watch Mode) */}
      {!playingItem && !activePlaylist && (
        <form
          onSubmit={submitSearch}
          className="flex flex-wrap items-center gap-2 border-b border-white/[0.06] bg-black/20 px-3 py-2"
        >
          <div className="relative min-w-[160px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/40" />
            <input
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder="Search YouTube videos or playlists (0 tokens)..."
              className="w-full rounded-full border border-white/10 bg-white/[0.04] py-1.5 pl-8 pr-7 text-[11px] text-white placeholder:text-white/35 focus:border-violet-400/50 focus:outline-none"
            />
            {queryInput && (
              <button
                type="button"
                onClick={() => {
                  setQueryInput("");
                  setActiveQuery("");
                  setFeed(lastTab);
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-white/40 hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <div className="inline-flex rounded-full bg-white/[0.05] p-0.5 text-[10px]">
            {(["videos", "playlists"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  setSearchType(t);
                  if (queryInput.trim()) {
                    setActiveQuery(queryInput.trim());
                    setFeed("search");
                  }
                }}
                className={`rounded-full px-2.5 py-1 font-medium transition ${
                  searchType === t ? "bg-violet-500/40 text-white" : "text-white/55 hover:text-white"
                }`}
              >
                {t === "videos" ? "Videos" : "Playlists"}
              </button>
            ))}
          </div>

          {searchType === "videos" && (
            <button
              type="button"
              onClick={() => {
                const next = sortMode === "latest" ? "relevance" : "latest";
                setSortMode(next);
              }}
              className={`rounded-full border px-2.5 py-1 text-[10px] font-medium transition ${
                sortMode === "latest"
                  ? "border-violet-400/50 bg-violet-500/25 text-violet-100"
                  : "border-white/10 bg-white/[0.04] text-white/55 hover:text-white"
              }`}
            >
              Latest
            </button>
          )}

          <button
            type="submit"
            className="rounded-full bg-violet-500/75 px-3 py-1 text-[11px] font-medium text-white transition hover:bg-violet-500"
          >
            Go
          </button>
        </form>
      )}

      {/* Watch Mode */}
      {playingItem ? (
        <div className="space-y-4 p-3">
          {playLoadingId && !playerArtifact && (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-white/65">
              <Loader2 className="h-5 w-5 animate-spin text-violet-400" /> Preparing Dione Player...
            </div>
          )}
          {playError && (
            <div className="rounded-xl border border-rose-400/20 bg-rose-500/10 p-3 text-xs text-rose-200">
              {playError}
            </div>
          )}
          {playerArtifact && <LocalPlayer key={playingItem.videoId} artifact={playerArtifact} />}

          {upNext.length > 0 && (
            <div className="space-y-2 border-t border-white/[0.08] pt-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-white/50">
                {activePlaylist ? `Up Next · ${activePlaylist.title}` : mixQueue.length > 0 ? "Up Next · Mix Tracks" : "Up Next"}
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {upNext.slice(0, 6).map((item) => (
                  <button
                    key={item.videoId}
                    type="button"
                    onClick={() => void handleCardClick(item)}
                    className="group flex gap-2.5 rounded-xl bg-white/[0.03] p-1.5 text-left transition hover:bg-white/[0.07]"
                  >
                    <div className="relative aspect-video w-28 shrink-0 overflow-hidden rounded-lg bg-black/40">
                      <img src={item.thumb} alt={item.title} loading="lazy" className="h-full w-full object-cover" />
                      {item.duration && (
                        <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1 py-0.5 font-mono text-[9px] text-white">
                          {item.duration}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1 py-0.5">
                      <p className="line-clamp-2 text-[11px] font-medium leading-snug text-white/90 group-hover:text-white">
                        {item.title}
                      </p>
                      <p className="mt-0.5 truncate text-[10px] text-white/45">
                        {item.channel}
                        {item.viewCount ? ` · ${fmtViews(item.viewCount)}` : ""}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Browse Grid */
        <div className="p-3">
          {loading && (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-white/60">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading...
            </div>
          )}

          {error && !loading && (
            <div className="rounded-xl border border-rose-400/20 bg-rose-500/10 p-3 text-xs text-rose-200">{error}</div>
          )}

          {!loading && !error && items.length === 0 && (
            <p className="py-8 text-center text-xs text-white/45">No items found. Try another search or tab.</p>
          )}

          {!loading && !error && items.length > 0 && (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {items.map((item) => {
                  const isPl = item.kind === "playlist" || Boolean(item.playlistId);
                  return (
                    <button
                      key={item.videoId}
                      type="button"
                      onClick={() => void handleCardClick(item)}
                      className="group flex flex-col overflow-hidden rounded-xl border border-white/[0.07] bg-white/[0.03] text-left transition hover:border-violet-400/40 hover:bg-white/[0.06]"
                    >
                      <div className="relative aspect-video w-full overflow-hidden bg-black/40">
                        {item.thumb ? (
                          <img
                            src={item.thumb}
                            alt={item.title}
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center bg-violet-950/35 text-violet-300/70">
                            <ListVideo className="h-9 w-9" />
                          </div>
                        )}
                        {isPl ? (
                          <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 rounded bg-black/80 px-1.5 py-0.5 text-[10px] font-medium text-violet-200">
                            <ListVideo className="h-3 w-3" />
                            {item.itemCount ? `${item.itemCount} videos` : "Playlist"}
                          </span>
                        ) : (
                          item.duration && (
                            <span className="absolute bottom-1.5 right-1.5 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[10px] text-white">
                              {item.duration}
                            </span>
                          )
                        )}
                        <div className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 transition group-hover:opacity-100">
                          <span className="grid h-10 w-10 place-items-center rounded-full bg-violet-500/90 text-white shadow-lg">
                            {isPl ? <ListVideo className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4 fill-current" />}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-1 flex-col gap-0.5 p-2.5">
                        <p className="line-clamp-2 text-[12px] font-medium leading-snug text-white/95">{item.title}</p>
                        <p className="truncate text-[10px] text-white/50">
                          {item.channel}
                          {!isPl && item.viewCount ? ` · ${fmtViews(item.viewCount)}` : ""}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
              {hasMore && (
                <div className="mt-3 flex justify-center">
                  <button
                    type="button"
                    onClick={() => void loadFeed(feed, { append: true })}
                    disabled={loadingMore}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-4 py-1.5 text-[11px] font-medium text-white/85 transition hover:bg-white/15 disabled:opacity-50"
                  >
                    {loadingMore ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    {loadingMore ? "Loading more..." : "Load more"}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
