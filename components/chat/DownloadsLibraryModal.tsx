"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  FolderDown,
  Headphones,
  Loader2,
  Music2,
  Pause,
  Play,
  Repeat,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  Video,
  X,
  Check,
  FolderPlus,
  Plus,
} from "lucide-react";
import { MiniDiscPlayer } from "./MiniDiscPlayer";

export interface DownloadedTrack {
  filename: string;
  size: number;
  modified: number;
}

export interface DownloadJobItem {
  id: string;
  title: string;
  state: "downloading" | "complete" | "error";
  error?: string;
}

function formatFileSize(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function cleanDownloadTitle(filename: string): string {
  const withoutExt = filename.replace(/\.[^.]+$/, "");
  const withoutId = withoutExt.replace(/\s*\[[A-Za-z0-9_-]{6,}\]\s*$/, "");
  return withoutId.trim() || filename;
}

export function extractVideoIdFromFilename(filename: string): string {
  const match = filename.match(/\[([A-Za-z0-9_-]{6,})\](?:\.[^.]+)?$/);
  return match ? match[1] : "";
}

export function extractYouTubeVideoId(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (host === "youtu.be") {
      const id = parsed.pathname.slice(1).split("/")[0];
      return /^[A-Za-z0-9_-]{6,}$/.test(id) ? id : "";
    }
    if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
      const v = parsed.searchParams.get("v") || "";
      if (/^[A-Za-z0-9_-]{6,}$/.test(v)) return v;
      const parts = parsed.pathname.split("/").filter(Boolean);
      const last = parts[parts.length - 1] || "";
      if (["shorts", "embed", "live"].includes(parts[0]) && /^[A-Za-z0-9_-]{6,}$/.test(last)) return last;
    }
  } catch {
    // ignore
  }
  return "";
}

type Props = {
  open: boolean;
  onClose: () => void;
  onReopen?: () => void;
  initialFilename?: string;
  onDownloadsChange?: (downloads: DownloadedTrack[]) => void;
};

export function DownloadsLibraryModal({ open, onClose, onReopen, initialFilename, onDownloadsChange }: Props) {
  const [downloads, setDownloads] = useState<DownloadedTrack[]>([]);
  const [jobs, setJobs] = useState<DownloadJobItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [removing, setRemoving] = useState("");
  const [activeFilename, setActiveFilename] = useState(initialFilename || "");
  const [mode, setMode] = useState<"music" | "video">("music");
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [loopOne, setLoopOne] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [playlists, setPlaylists] = useState<{ id: string; name: string; files: string[] }[]>([]);
  const [activePlaylistId, setActivePlaylistId] = useState<string>("all");
  const [creatingPlaylist, setCreatingPlaylist] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [assigningFile, setAssigningFile] = useState<string>("");

  useEffect(() => {
    try {
      const raw = localStorage.getItem("hina_dl_playlists_v1");
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        setPlaylists(
          parsed.filter(
            (pl) => pl && typeof pl.id === "string" && typeof pl.name === "string" && Array.isArray(pl.files)
          )
        );
      }
    } catch {
      // ignore corrupted storage
    }
  }, []);

  const persistPlaylists = (next: { id: string; name: string; files: string[] }[]) => {
    setPlaylists(next);
    try {
      localStorage.setItem("hina_dl_playlists_v1", JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  };

  const createPlaylist = (nameRaw: string) => {
    const name = nameRaw.trim().slice(0, 32);
    if (!name) return;
    const id = `pl-${Date.now()}`;
    const next = [...playlists, { id, name, files: [] }];
    persistPlaylists(next);
    setActivePlaylistId(id);
    setNewPlaylistName("");
    setCreatingPlaylist(false);
  };

  const deletePlaylist = (id: string) => {
    const next = playlists.filter((pl) => pl.id !== id);
    persistPlaylists(next);
    if (activePlaylistId === id) setActivePlaylistId("all");
  };

  const toggleTrackInPlaylist = (playlistId: string, filename: string) => {
    const next = playlists.map((pl) => {
      if (pl.id !== playlistId) return pl;
      const has = pl.files.includes(filename);
      return {
        ...pl,
        files: has ? pl.files.filter((f) => f !== filename) : [...pl.files, filename],
      };
    });
    persistPlaylists(next);
  };
  const mediaRef = useRef<HTMLVideoElement | null>(null);

  const loadDownloads = useCallback(async () => {
    try {
      const response = await fetch("/api/player/downloads", { cache: "no-store" });
      const data = (await response.json()) as {
        ok?: boolean;
        error?: string;
        downloads?: DownloadedTrack[];
        jobs?: DownloadJobItem[];
      };
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Could not load downloads.");
      }
      const next = Array.isArray(data.downloads) ? data.downloads : [];
      setDownloads(next);
      setJobs(Array.isArray(data.jobs) ? data.jobs : []);
      setError("");
      onDownloadsChange?.(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load downloads.");
    } finally {
      setLoading(false);
    }
  }, [onDownloadsChange]);

  useEffect(() => {
    if (!open) return;
    if (initialFilename) setActiveFilename(initialFilename);
    setLoading(true);
    void loadDownloads();
    const timer = window.setInterval(() => void loadDownloads(), 3000);
    return () => window.clearInterval(timer);
  }, [open, initialFilename, loadDownloads]);

  // In Video mode, auto-pause when the drawer is closed OR user leaves the tab.
  useEffect(() => {
    if (!open && mode === "video") {
      mediaRef.current?.pause();
    }
  }, [open, mode]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden && mode === "video") {
        mediaRef.current?.pause();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [mode]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const activePlaylist = useMemo(
    () => playlists.find((pl) => pl.id === activePlaylistId) ?? null,
    [playlists, activePlaylistId]
  );

  const filtered = useMemo(() => {
    const tokens = search
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const pool = activePlaylist
      ? downloads.filter((item) => activePlaylist.files.includes(item.filename))
      : downloads;
    if (!tokens.length) return pool;
    return pool.filter((item) => {
      const hay = `${cleanDownloadTitle(item.filename)} ${item.filename}`.toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [downloads, search, activePlaylist]);

  const activeTrack = useMemo(
    () => downloads.find((item) => item.filename === activeFilename) ?? null,
    [downloads, activeFilename],
  );

  const activeThumbnail = useMemo(() => {
    if (!activeTrack) return undefined;
    const id = extractVideoIdFromFilename(activeTrack.filename);
    return id ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg` : undefined;
  }, [activeTrack]);

  const activeJobs = jobs.filter((job) => job.state === "downloading");

  const playTrack = (filename: string) => {
    if (activeFilename === filename && mediaRef.current) {
      if (mediaRef.current.paused) void mediaRef.current.play().catch(() => {});
      else mediaRef.current.pause();
      return;
    }
    setActiveFilename(filename);
    setCurrentTime(0);
    setDuration(0);
  };

  const skipTrack = (direction: 1 | -1) => {
    if (!filtered.length) return;
    if (shuffle && filtered.length > 1) {
      const choices = filtered.filter((item) => item.filename !== activeFilename);
      const next = choices[Math.floor(Math.random() * choices.length)];
      if (next) setActiveFilename(next.filename);
      return;
    }
    const idx = filtered.findIndex((item) => item.filename === activeFilename);
    const nextIdx = idx < 0 ? 0 : (idx + direction + filtered.length) % filtered.length;
    setActiveFilename(filtered[nextIdx].filename);
  };

  const removeTrack = async (filename: string) => {
    if (removing) return;
    setRemoving(filename);
    setError("");
    try {
      const response = await fetch("/api/player/downloads", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename }),
      });
      const data = (await response.json()) as { ok?: boolean; error?: string };
      if (!response.ok || !data.ok) throw new Error(data.error || "Could not remove that track.");
      setDownloads((prev) => {
        const next = prev.filter((item) => item.filename !== filename);
        onDownloadsChange?.(next);
        return next;
      });
      if (activeFilename === filename) {
        setActiveFilename("");
        setPlaying(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove that track.");
    } finally {
      setRemoving("");
    }
  };

  const stopAndClear = () => {
    mediaRef.current?.pause();
    setActiveFilename("");
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
  };

  if (typeof document === "undefined") return null;
  if (!open && !activeTrack) return null;

  return (
    <>
      {createPortal(
        <aside
          role="dialog"
          aria-modal="false"
          aria-label="Downloads library"
          className={
            open
              ? "fixed inset-y-0 right-0 z-[9970] flex w-full max-w-md flex-col border-l border-white/10 bg-zinc-950/95 text-zinc-100 shadow-[-16px_0_50px_-16px_rgba(0,0,0,0.85)] backdrop-blur-xl transition-transform duration-200"
              : "pointer-events-none fixed -left-[9999px] h-0 w-0 overflow-hidden opacity-0"
          }
        >
          {/* Header */}
          <header className="flex items-center gap-2.5 border-b border-white/10 px-4 py-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-violet-500/20 text-violet-300">
              <FolderDown className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-sm font-semibold">Downloads Library</h2>
              <p className="truncate text-[11px] text-zinc-400">
                {downloads.length} {downloads.length === 1 ? "track" : "tracks"} saved offline
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-white/10 bg-white/5 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setMode("music")}
                title="Music mode — keeps playing when you close the drawer"
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
                  mode === "music" ? "bg-violet-500/30 text-violet-100" : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Headphones className="h-3 w-3" />
                Music
              </button>
              <button
                type="button"
                onClick={() => setMode("video")}
                title="Video mode — pauses when you close or switch away"
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
                  mode === "video" ? "bg-violet-500/30 text-violet-100" : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Video className="h-3 w-3" />
                Video
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Minimize downloads library"
              title={mode === "music" && activeTrack ? "Minimize (music keeps playing)" : "Close downloads library"}
              className="grid h-8 w-8 place-items-center rounded-lg text-zinc-400 transition hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </header>

          {/* Persistent offline media element (kept mounted in Music mode when drawer closes) */}
          {activeTrack && (
            <div className="border-b border-white/10 bg-black/50 p-3">
              <video
                ref={mediaRef}
                key={activeTrack.filename}
                src={`/api/player/downloads/stream?filename=${encodeURIComponent(activeTrack.filename)}`}
                controls
                autoPlay
                loop={loopOne}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onDurationChange={(e) => {
                  if (Number.isFinite(e.currentTarget.duration)) setDuration(e.currentTarget.duration);
                }}
                onEnded={() => {
                  if (!loopOne) skipTrack(1);
                }}
                className={mode === "music" ? "h-10 w-full rounded-lg bg-zinc-900" : "aspect-video max-h-56 w-full rounded-xl bg-black"}
              />
              <div className="mt-2.5 flex items-center gap-2">
                {activeThumbnail ? (
                  <img src={activeThumbnail} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover ring-1 ring-white/20" />
                ) : (
                  <Music2 className="h-4 w-4 shrink-0 text-violet-300" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-white" title={activeTrack.filename}>
                    {cleanDownloadTitle(activeTrack.filename)}
                  </p>
                  <p className="text-[10px] text-zinc-400">
                    {formatFileSize(activeTrack.size)} · {mode === "music" ? "Keeps playing in background" : "Pauses when hidden"}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setShuffle((v) => !v)}
                    aria-label="Toggle shuffle"
                    className={`grid h-7 w-7 place-items-center rounded-lg transition ${shuffle ? "bg-violet-500/25 text-violet-200" : "text-zinc-400 hover:bg-white/10 hover:text-white"}`}
                  >
                    <Shuffle className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => skipTrack(-1)}
                    aria-label="Previous track"
                    className="grid h-7 w-7 place-items-center rounded-lg text-zinc-300 hover:bg-white/10 hover:text-white"
                  >
                    <SkipBack className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => playTrack(activeTrack.filename)}
                    aria-label={playing ? "Pause" : "Play"}
                    className="grid h-7 w-7 place-items-center rounded-lg bg-violet-500 text-white hover:bg-violet-400"
                  >
                    {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => skipTrack(1)}
                    aria-label="Next track"
                    className="grid h-7 w-7 place-items-center rounded-lg text-zinc-300 hover:bg-white/10 hover:text-white"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setLoopOne((v) => !v)}
                    aria-label="Repeat current track"
                    className={`grid h-7 w-7 place-items-center rounded-lg transition ${loopOne ? "bg-violet-500/25 text-violet-200" : "text-zinc-400 hover:bg-white/10 hover:text-white"}`}
                  >
                    <Repeat className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Search */}
          <div className="border-b border-white/10 px-4 py-2.5">
            <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 focus-within:border-violet-400/50">
              <Search className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search downloaded songs or videos…"
                className="w-full bg-transparent text-xs text-zinc-100 placeholder:text-zinc-500 outline-none"
              />
            </div>
            {/* Playlist / Folder Chips */}
            <div className="hina-no-scrollbar mt-2 flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setActivePlaylistId("all")}
                className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-medium transition ${
                  activePlaylistId === "all"
                    ? "bg-violet-500/35 text-white"
                    : "bg-white/[0.05] text-zinc-400 hover:bg-white/10 hover:text-zinc-200"
                }`}
              >
                All ({downloads.length})
              </button>
              {playlists.map((pl) => {
                const isAct = activePlaylistId === pl.id;
                const count = pl.files.filter((f) => downloads.some((d) => d.filename === f)).length;
                return (
                  <div
                    key={pl.id}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full pl-2.5 pr-1.5 py-1 text-[10px] font-medium transition ${
                      isAct
                        ? "bg-violet-500/35 text-white"
                        : "bg-white/[0.05] text-zinc-400 hover:bg-white/10 hover:text-zinc-200"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActivePlaylistId(pl.id)}
                      className="whitespace-nowrap"
                    >
                      {pl.name} ({count})
                    </button>
                    <button
                      type="button"
                      onClick={() => deletePlaylist(pl.id)}
                      title={`Delete playlist "${pl.name}" (keeps files on disk)`}
                      className="rounded-full p-0.5 text-zinc-400 hover:bg-white/15 hover:text-rose-300"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                );
              })}
              {creatingPlaylist ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    createPlaylist(newPlaylistName);
                  }}
                  className="flex shrink-0 items-center gap-1 rounded-full border border-white/15 bg-white/[0.06] px-2 py-0.5"
                >
                  <input
                    value={newPlaylistName}
                    onChange={(e) => setNewPlaylistName(e.target.value)}
                    placeholder="Folder name..."
                    autoFocus
                    className="w-24 bg-transparent text-[10px] text-white placeholder:text-zinc-500 focus:outline-none"
                  />
                  <button type="submit" className="text-[10px] font-medium text-violet-300 hover:text-white">
                    Add
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingPlaylist(false);
                      setNewPlaylistName("");
                    }}
                    className="text-zinc-400 hover:text-white"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setCreatingPlaylist(true)}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-dashed border-white/15 px-2.5 py-1 text-[10px] font-medium text-zinc-400 transition hover:border-violet-400/50 hover:text-white"
                >
                  <Plus className="h-3 w-3" /> Playlist
                </button>
              )}
            </div>
          </div>

          {/* Track list */}
          <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3">
            {activeJobs.map((job) => (
              <div key={job.id} className="flex items-center gap-2.5 rounded-xl border border-violet-400/20 bg-violet-500/10 px-3 py-2 text-xs text-violet-100">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-violet-300" />
                <span className="min-w-0 flex-1 truncate">{job.title}</span>
                <span className="text-[11px] text-violet-300">Downloading…</span>
              </div>
            ))}

            {loading && downloads.length === 0 && (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-zinc-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading your downloads…
              </div>
            )}

            {!loading && filtered.length === 0 && activeJobs.length === 0 && (
              <p className="py-10 text-center text-xs text-zinc-500">
                {downloads.length === 0 ? "No saved songs or videos yet." : activePlaylist ? `No tracks in "${activePlaylist.name}" yet — click the folder icon on any track in All.` : "No downloads match your search."}
              </p>
            )}

            {filtered.map((item) => {
              const isCurrent = activeFilename === item.filename;
              const title = cleanDownloadTitle(item.filename);
              return (
                <div
                  key={item.filename}
                  className={`group flex flex-wrap min-w-0 items-center gap-x-2.5 gap-y-1 rounded-xl border px-3 py-2 transition ${
                    isCurrent
                      ? "border-violet-400/40 bg-violet-500/15"
                      : "border-transparent bg-white/[0.04] hover:border-white/10 hover:bg-white/[0.07]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => playTrack(item.filename)}
                    aria-label={isCurrent && playing ? `Pause ${title}` : `Play ${title}`}
                    className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg transition ${
                      isCurrent
                        ? "bg-violet-500 text-white"
                        : "bg-white/10 text-zinc-200 group-hover:bg-violet-500 group-hover:text-white"
                    }`}
                  >
                    {isCurrent && playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => playTrack(item.filename)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className={`truncate text-xs font-medium ${isCurrent ? "text-violet-100" : "text-zinc-100"}`} title={item.filename}>
                      {title}
                    </p>
                    <p className="text-[10px] text-zinc-400">{formatFileSize(item.size)}</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAssigningFile((cur) => (cur === item.filename ? "" : item.filename))}
                    title="Add or remove from playlists"
                    className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg transition ${
                      assigningFile === item.filename
                        ? "bg-violet-500/25 text-violet-200"
                        : "text-zinc-500 hover:bg-white/10 hover:text-zinc-200"
                    }`}
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void removeTrack(item.filename)}
                    disabled={Boolean(removing)}
                    aria-label={`Remove ${title}`}
                    title="Remove download"
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-zinc-500 transition hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40"
                  >
                    {removing === item.filename ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                  </button>
                  {assigningFile === item.filename && (
                    <div className="w-full basis-full mt-1.5 flex flex-wrap items-center gap-1.5 border-t border-white/[0.08] pt-2">
                      {playlists.length === 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            setAssigningFile("");
                            setCreatingPlaylist(true);
                          }}
                          className="text-[10px] text-violet-300 hover:underline"
                        >
                          + Create your first playlist
                        </button>
                      ) : (
                        playlists.map((pl) => {
                          const included = pl.files.includes(item.filename);
                          return (
                            <button
                              key={pl.id}
                              type="button"
                              onClick={() => toggleTrackInPlaylist(pl.id, item.filename)}
                              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-medium transition ${
                                included
                                  ? "bg-violet-500/35 text-violet-100"
                                  : "bg-white/[0.06] text-zinc-400 hover:bg-white/10 hover:text-white"
                              }`}
                            >
                              {included && <Check className="h-2.5 w-2.5" />}
                              {pl.name}
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {error && (
              <p role="alert" className="rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {error}
              </p>
            )}
          </div>
        </aside>,
        document.body,
      )}

      {/* Floating spinning mini disc when minimized in Music mode */}
      {!open && activeTrack && mode === "music" && (
        <MiniDiscPlayer
          title={cleanDownloadTitle(activeTrack.filename)}
          thumbnailUrl={activeThumbnail}
          playing={playing}
          currentTime={currentTime}
          duration={duration}
          mode={mode}
          onToggleMode={() => setMode((m) => (m === "music" ? "video" : "music"))}
          onTogglePlay={() => playTrack(activeTrack.filename)}
          onSeek={(time) => {
            if (mediaRef.current) mediaRef.current.currentTime = time;
            setCurrentTime(time);
          }}
          onPrev={() => skipTrack(-1)}
          onNext={() => skipTrack(1)}
          shuffle={shuffle}
          onToggleShuffle={() => setShuffle((v) => !v)}
          loop={loopOne}
          onToggleLoop={() => setLoopOne((v) => !v)}
          onExpand={onReopen}
          expandLabel="Library"
          onClose={stopAndClear}
        />
      )}
    </>
  );
}
