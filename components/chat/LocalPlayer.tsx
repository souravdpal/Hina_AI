"use client";

import { VideoDrawer } from "./VideoDrawer";

import Hls from "hls.js";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Check, Download, ExternalLink, FolderDown, Headphones, History, Loader2, Maximize, Minimize, Pause, Play, Repeat, RotateCcw, Trash2, Video, Volume2, VolumeX, X } from "lucide-react";
import type { SkillGuiArtifact } from "@/interface/chat";
import { DownloadsLibraryModal, extractYouTubeVideoId } from "./DownloadsLibraryModal";
import { MiniDiscPlayer } from "./MiniDiscPlayer";

const CLOSED_PLAYER_KEY = "hina:closed-player-sessions";
const CLOSED_PLAYER_EVENT = "hina:closed-player-change";
const PLAYER_PROGRESS_KEY = "hina:player-progress-v1";
const SPEED_OPTIONS = ["0.5", "0.75", "1", "1.25", "1.5", "1.75", "2"];

interface QualityOption {
  index: number;
  height: number;
  label: string;
}

interface StatusPayload {
  state?: string;
  stage?: string;
  title?: string;
  duration?: number | null;
  hls_url?: string;
  error?: string;
}

interface SavedProgress {
  resumeTime: number;
  duration: number;
  title?: string;
  quality?: string;
}

interface PlayerDownload {
  filename: string;
  size: number;
  modified: number;
}

interface PlayerDownloadJob {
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

function formatClock(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const value = Math.floor(seconds);
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  const remainder = String(value % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${remainder}` : `${minutes}:${remainder}`;
}

function deriveHlsUrl(streamUrl: string, sessionId?: string): string {
  if (!streamUrl) return "";
  try {
    const parsed = new URL(streamUrl);
    if (sessionId && parsed.pathname.includes(`/stream/${sessionId}`)) {
      parsed.pathname = parsed.pathname.replace(`/stream/${sessionId}`, `/hls/${sessionId}/master.m3u8`);
      parsed.search = "";
      return parsed.toString();
    }
    const replaced = streamUrl.replace(/\/stream\/([^/?#]+)/, "/hls/$1/master.m3u8");
    return replaced !== streamUrl ? replaced : "";
  } catch {
    return "";
  }
}

function subscribeClosedPlayers(callback: () => void) {
  window.addEventListener(CLOSED_PLAYER_EVENT, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(CLOSED_PLAYER_EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}

function isSessionClosedInStorage(sessionId?: string): boolean {
  if (!sessionId || typeof window === "undefined") return false;
  try {
    const ended = JSON.parse(localStorage.getItem(CLOSED_PLAYER_KEY) ?? "[]") as unknown;
    return Array.isArray(ended) && ended.includes(sessionId);
  } catch {
    return false;
  }
}

function readLocalProgress(key?: string): SavedProgress | null {
  if (!key || typeof window === "undefined") return null;
  try {
    const map = JSON.parse(localStorage.getItem(PLAYER_PROGRESS_KEY) ?? "{}") as Record<string, SavedProgress>;
    const entry = map?.[key];
    if (entry && typeof entry.resumeTime === "number" && Number.isFinite(entry.resumeTime)) {
      return entry;
    }
  } catch {
    // Ignore malformed local storage
  }
  return null;
}

function writeLocalProgress(key: string, entry: SavedProgress) {
  if (!key || typeof window === "undefined") return;
  try {
    const map = JSON.parse(localStorage.getItem(PLAYER_PROGRESS_KEY) ?? "{}") as Record<string, SavedProgress>;
    const next = { ...(map && typeof map === "object" ? map : {}), [key]: entry };
    const keys = Object.keys(next);
    if (keys.length > 80) {
      for (const oldKey of keys.slice(0, keys.length - 80)) delete next[oldKey];
    }
    localStorage.setItem(PLAYER_PROGRESS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

export function LocalPlayer({ artifact }: { artifact: SkillGuiArtifact }) {
  const sourceUrl = artifact.sourceUrl ?? "";
  const progressKey = sourceUrl || artifact.sessionId || "";

  const [activeUrl, setActiveUrl] = useState(artifact.url ?? "");
  const [activeSessionId, setActiveSessionId] = useState(artifact.sessionId ?? "");
  const [activeQualityHint, setActiveQualityHint] = useState(artifact.quality ?? "best");
  const [reopened, setReopened] = useState(false);

  const initialLocal = readLocalProgress(progressKey);
  const initialResume = Math.max(artifact.resumeTime ?? 0, initialLocal?.resumeTime ?? 0);
  const initialDuration = Math.max(artifact.duration ?? 0, initialLocal?.duration ?? 0);

  const videoRef = useRef<HTMLVideoElement>(null);
  const frameRef = useRef<HTMLElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const osdTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hideControlsTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const controlsHoveredRef = useRef(false);
  const pendingSeekRef = useRef(initialResume > 1 ? initialResume : 0);
  const lastSavedTimeRef = useRef(initialResume);
  const lastSaveWallRef = useRef(0);
  const scrollSnapshot = useRef<{ elements: Array<{ element: HTMLElement; top: number; left: number }>; x: number; y: number } | null>(null);

  const [closedOverride, setClosedOverride] = useState(false);
  const closedInStorage = useSyncExternalStore(
    subscribeClosedPlayers,
    () => isSessionClosedInStorage(activeSessionId),
    () => false
  );
  const closed = !reopened && (closedOverride || closedInStorage);

  const [needsReopen, setNeedsReopen] = useState(false);
  const [reopening, setReopening] = useState(false);
  const [savedResumeTime, setSavedResumeTime] = useState(initialResume);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [miniPos, setMiniPos] = useState<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{ dx: number; dy: number; sx: number; sy: number } | null>(null);
  const draggedRef = useRef(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);

  const startMiniDrag = (e: React.PointerEvent) => {
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect) return;
    draggedRef.current = false;
    dragRef.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top, sx: e.clientX, sy: e.clientY };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const moveMiniDrag = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    if (Math.hypot(e.clientX - dragRef.current.sx, e.clientY - dragRef.current.sy) > 4) draggedRef.current = true;
    const x = Math.min(Math.max(8, e.clientX - dragRef.current.dx), window.innerWidth - 340);
    const y = Math.min(Math.max(8, e.clientY - dragRef.current.dy), window.innerHeight - 210);
    setMiniPos({ x, y });
  };
  const endMiniDrag = () => { dragRef.current = null; };
  const [recsOpen, setRecsOpen] = useState(false);
  const [recsBusy, setRecsBusy] = useState(false);
  const [recs, setRecs] = useState<Array<{ label: string; description: string; url: string }>>([]);

  const loadUpNext = async () => {
    setRecsOpen((v) => !v);
    if (recs.length > 0 || recsBusy || !streamTitle) return;
    setRecsBusy(true);
    try {
      const res = await fetch("/api/skills/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skillId: "music-videos", functionName: "quick_search", arguments: { query: streamTitle.replace(/\s*[(\[](?:official|lyrics?|audio|video|hd|4k|mv|slowed|reverb|visualizer)[^)\]]*[)\]]/gi, "").replace(/\s*\|.*$/, "").trim().slice(0, 60) || streamTitle, limit: 8 } }),
      });
      const txt = await res.text();
      const out: Array<{ label: string; description: string; url: string }> = [];
      const seen = new Set<string>();
      const walk = (v: unknown) => {
        if (typeof v === "string") {
        const t = v.trim();
        if (t.startsWith("{") || t.startsWith("[")) { try { walk(JSON.parse(t)); } catch {} }
        return;
      }
      if (!v || typeof v !== "object") return;
        if (Array.isArray(v)) { v.forEach(walk); return; }
        const r = v as Record<string, unknown>;
        const url = String(r.url || "");
        const label = String(r.label || "").trim();
        if (r.kind === "link" && url && label && !seen.has(url)) {
          seen.add(url);
          out.push({ label, description: String(r.description || ""), url });
        }
        Object.values(r).forEach(walk);
      };
      txt.split("\n").forEach((ln) => {
        const pay = ln.trim().replace(/^data:\s*/, "");
        if (pay.startsWith("{") || pay.startsWith("[")) try { walk(JSON.parse(pay)); } catch {}
      });
      setRecs(out);
    } finally { setRecsBusy(false); }
  };
  const [controlsVisible, setControlsVisible] = useState(true);
  const [hlsSource, setHlsSource] = useState("");
  const [fallbackSource, setFallbackSource] = useState("");
  const [streamTitle, setStreamTitle] = useState(artifact.label || initialLocal?.title || "Video");
  const [preparingStage, setPreparingStage] = useState("Preparing video stream…");
  const [retrying, setRetrying] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const [ready, setReady] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [mutedAutoplay, setMutedAutoplay] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [loop, setLoop] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [currentTime, setCurrentTime] = useState(initialResume);
  const [duration, setDuration] = useState(initialDuration);
  const [speed, setSpeed] = useState("1");
  const speedRef = useRef(speed);
  const [qualityLevels, setQualityLevels] = useState<QualityOption[]>([]);
  const [selectedQuality, setSelectedQuality] = useState(-1);
  const [activeAutoHeight, setActiveAutoHeight] = useState<number | null>(null);
  const [osdMessage, setOsdMessage] = useState("");
  const [error, setError] = useState("");
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const [downloads, setDownloads] = useState<PlayerDownload[]>([]);
  const [downloadJobs, setDownloadJobs] = useState<PlayerDownloadJob[]>([]);
  const [downloadJobId, setDownloadJobId] = useState("");
  const [downloadStarting, setDownloadStarting] = useState(false);
  const [downloadsLoading, setDownloadsLoading] = useState(false);
  const [removingDownload, setRemovingDownload] = useState("");
  const [downloadError, setDownloadError] = useState("");
  const [playerMode, setPlayerMode] = useState<"video" | "music">("video");
  const [isInView, setIsInView] = useState(true);
  const isMiniVideo = !isInView && !isFullscreen && !closed && !needsReopen && playerMode === "video" && ready;

  const currentVideoId = useMemo(() => (sourceUrl ? extractYouTubeVideoId(sourceUrl) : ""), [sourceUrl]);
  const currentThumbnail = currentVideoId ? `https://i.ytimg.com/vi/${currentVideoId}/mqdefault.jpg` : undefined;
  const downloadedMatch = useMemo(() => {
    if (!currentVideoId) return null;
    const token = `[${currentVideoId}]`;
    return downloads.find((item) => item.filename.includes(token)) ?? null;
  }, [downloads, currentVideoId]);
  const isAlreadyDownloaded = Boolean(downloadedMatch);

  const hasActiveStream = Boolean(hlsSource || fallbackSource);
  const showSavedHistoryCard = Boolean(sourceUrl) && (closed || needsReopen);

  const persistProgress = useCallback((
    timeValue: number,
    durationValue: number,
    options?: { force?: boolean; reset?: boolean; titleOverride?: string }
  ) => {
    if (!sourceUrl && !progressKey) return;
    const cleanTime = Number.isFinite(timeValue) && timeValue >= 0 ? Math.floor(timeValue * 10) / 10 : 0;
    const cleanDuration = Number.isFinite(durationValue) && durationValue > 0 ? Math.floor(durationValue * 10) / 10 : 0;

    if (!options?.force && !options?.reset) {
      const now = Date.now();
      if (Math.abs(cleanTime - lastSavedTimeRef.current) < 2 && now - lastSaveWallRef.current < 4000) {
        return;
      }
      if (now - lastSaveWallRef.current < 3500) {
        return;
      }
    }

    lastSavedTimeRef.current = cleanTime;
    lastSaveWallRef.current = Date.now();
    setSavedResumeTime(cleanTime);

    if (progressKey) {
      writeLocalProgress(progressKey, {
        resumeTime: cleanTime,
        duration: cleanDuration || duration,
        title: options?.titleOverride || streamTitle,
        quality: activeQualityHint,
      });
    }

    if (sourceUrl) {
      const payload = JSON.stringify({
        sourceUrl,
        sessionId: activeSessionId,
        title: options?.titleOverride || streamTitle,
        quality: activeQualityHint,
        resumeTime: cleanTime,
        duration: cleanDuration || duration,
        reset: options?.reset === true,
      });
      void fetch("/api/player/progress", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        keepalive: true,
      }).catch(() => {});
    }
  }, [activeQualityHint, activeSessionId, duration, progressKey, sourceUrl, streamTitle]);

  const showOsd = useCallback((text: string) => {
    setOsdMessage(text);
    if (osdTimerRef.current) clearTimeout(osdTimerRef.current);
    osdTimerRef.current = setTimeout(() => {
      setOsdMessage("");
    }, 1300);
  }, []);

  const refreshDownloads = useCallback(async () => {
    try {
      const response = await fetch("/api/player/downloads", { cache: "no-store" });
      const result = await response.json() as { ok?: boolean; error?: string; downloads?: PlayerDownload[]; jobs?: PlayerDownloadJob[] };
      if (!response.ok || !result.ok) throw new Error(result.error || "Could not load video downloads.");
      const nextDownloads = Array.isArray(result.downloads) ? result.downloads : [];
      const nextJobs = Array.isArray(result.jobs) ? result.jobs : [];
      setDownloads(nextDownloads);
      setDownloadJobs(nextJobs);
      if (downloadJobId) {
        const job = nextJobs.find((item) => item.id === downloadJobId);
        if (job?.state === "complete") {
          setDownloadJobId("");
          setDownloadError("");
          showOsd("Saved in Downloads");
        } else if (job?.state === "error") {
          setDownloadJobId("");
          setDownloadError(job.error || "The video download failed.");
        }
      }
    } catch (downloadFailure) {
      setDownloadError(downloadFailure instanceof Error ? downloadFailure.message : "Could not load video downloads.");
    } finally {
      setDownloadsLoading(false);
    }
  }, [downloadJobId, showOsd]);

  const startVideoDownload = async () => {
    if (!sourceUrl || downloadStarting || downloadJobId) return;
    setDownloadStarting(true);
    setDownloadError("");
    setControlsVisible(true);
    try {
      const response = await fetch("/api/player/downloads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceUrl, quality: activeQualityHint }),
      });
      const result = await response.json() as { ok?: boolean; error?: string; job?: PlayerDownloadJob };
      if (!response.ok || !result.ok || !result.job?.id) throw new Error(result.error || "Could not start the video download.");
      setDownloadJobId(result.job.id);
      setDownloadsOpen(true);
      showOsd("Download started");
    } catch (downloadFailure) {
      setDownloadError(downloadFailure instanceof Error ? downloadFailure.message : "Could not start the video download.");
    } finally {
      setDownloadStarting(false);
    }
  };

  const removeVideoDownload = async (filename: string) => {
    if (removingDownload) return;
    setRemovingDownload(filename);
    setDownloadError("");
    try {
      const response = await fetch("/api/player/downloads", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename }),
      });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error || "Could not remove that video.");
      setDownloads((current) => current.filter((item) => item.filename !== filename));
    } catch (downloadFailure) {
      setDownloadError(downloadFailure instanceof Error ? downloadFailure.message : "Could not remove that video.");
    } finally {
      setRemovingDownload("");
    }
  };

  useEffect(() => {
    if (!sourceUrl && !downloadJobId) return;
    void refreshDownloads();
    if (!downloadJobId) return;
    const timer = setInterval(() => void refreshDownloads(), 2200);
    return () => clearInterval(timer);
  }, [sourceUrl, downloadJobId, refreshDownloads]);

  // Track whether the stationary player slot is visible in the viewport.
  useEffect(() => {
    const el = anchorRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        setIsInView(Boolean(entry?.isIntersecting));
      },
      { threshold: 0.15 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [closed, needsReopen]);

  // In Video mode, auto-pause if the user scrolls away or leaves the browser tab.
  // Auto-pause removed so floating draggable mini-video keeps playing while scrolling.

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden && playerMode === "video") {
        videoRef.current?.pause();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [playerMode]);

  const bumpControlsVisibility = useCallback(() => {
    setControlsVisible(true);
    if (hideControlsTimerRef.current) clearTimeout(hideControlsTimerRef.current);
    hideControlsTimerRef.current = setTimeout(() => {
      const video = videoRef.current;
      if (video && !video.paused && !video.ended && !controlsHoveredRef.current) {
        setControlsVisible(false);
      }
    }, 2400);
  }, []);

  const destroyHls = useCallback(() => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (osdTimerRef.current) clearTimeout(osdTimerRef.current);
      if (hideControlsTimerRef.current) clearTimeout(hideControlsTimerRef.current);
      destroyHls();
    };
  }, [destroyHls]);

  useEffect(() => {
    const saveBeforeUnload = () => {
      const video = videoRef.current;
      if (video && video.currentTime > 0) {
        persistProgress(video.currentTime, video.duration || duration, { force: true });
      }
    };
    window.addEventListener("pagehide", saveBeforeUnload);
    return () => window.removeEventListener("pagehide", saveBeforeUnload);
  }, [duration, persistProgress]);

  useEffect(() => {
    const restoreScroll = () => {
      const snapshot = scrollSnapshot.current;
      if (!snapshot) return;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        snapshot.elements.forEach(({ element, top, left }) => {
          if (element.isConnected) {
            element.scrollTop = top;
            element.scrollLeft = left;
          }
        });
        window.scrollTo(snapshot.x, snapshot.y);
        scrollSnapshot.current = null;
      }));
    };
    const handleFullscreenChange = () => {
      const active = document.fullscreenElement === frameRef.current;
      setIsFullscreen(active);
      setControlsVisible(true);
      if (!active) restoreScroll();
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  // Poll /status/<session_id> until the local server marks the session ready.
  // If the session expired after a restart and we have sourceUrl, present the
  // saved history card so the user can resume right where they left off.
  useEffect(() => {
    if (!activeUrl || !activeSessionId || closed || needsReopen) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let retries = 0;

    destroyHls();

    const poll = async () => {
      try {
        const stream = new URL(activeUrl);
        const response = await fetch(`${stream.origin}/status/${activeSessionId}`, { cache: "no-store" });
        if (!response.ok) {
          if (response.status === 404) {
            if (sourceUrl) {
              setNeedsReopen(true);
              return;
            }
            throw new Error("The local player session ended before the stream was ready. Close it and ask Dione to reopen the video.");
          }
          if (retries >= 5) {
            if (sourceUrl) {
              setNeedsReopen(true);
              return;
            }
            throw new Error("The local player could not check stream progress. Close it and ask Dione to reopen the video.");
          }
          retries++;
          if (active) timer = setTimeout(poll, Math.min(2000, 500 * retries));
          return;
        }
        const status = await response.json() as StatusPayload;
        if (!active) return;
        retries = 0;
        if (status.title) setStreamTitle(status.title);
        if (status.stage) setPreparingStage(status.stage);
        if (status.state === "ready") {
          if (typeof status.duration === "number" && Number.isFinite(status.duration)) {
            setDuration(status.duration);
          }
          const candidateHls = status.hls_url || deriveHlsUrl(activeUrl, activeSessionId);
          if (candidateHls && Hls.isSupported()) {
            setHlsSource(candidateHls);
          } else {
            setFallbackSource(activeUrl);
          }
          return;
        }
        if (status.state === "error") {
          setError(status.error || "The local player could not prepare this stream.");
          return;
        }
        timer = setTimeout(poll, 850);
      } catch (cause) {
        if (!active) return;
        if (retries < 4 && !(cause instanceof Error && cause.message.includes("session ended"))) {
          retries++;
          timer = setTimeout(poll, Math.min(1800, 400 * retries));
          return;
        }
        if (sourceUrl) {
          setNeedsReopen(true);
          return;
        }
        setError(cause instanceof Error ? cause.message : "Could not check the video stream status.");
      }
    };

    void poll();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [activeUrl, activeSessionId, closed, needsReopen, retryToken, destroyHls, sourceUrl]);

  const startPlayback = useCallback(async (video: HTMLVideoElement, isLive: () => boolean) => {
    try {
      await video.play();
      if (isLive()) {
        setPlaying(true);
        setBlocked(false);
        bumpControlsVisibility();
      }
    } catch {
      if (!isLive()) return;
      video.muted = true;
      setMuted(true);
      try {
        await video.play();
        if (isLive()) {
          setPlaying(true);
          setMutedAutoplay(true);
          bumpControlsVisibility();
        }
      } catch {
        if (isLive()) setBlocked(true);
      }
    }
  }, [bumpControlsVisibility]);

  // Attach hls.js to <video> when hlsSource is ready, starting at pendingSeekRef.current
  // so resuming does NOT re-cache earlier segments.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || closed || needsReopen || !hlsSource || !Hls.isSupported()) return;

    let live = true;
    let manifestParsed = false;
    let mediaRetries = 0;
    let networkRetries = 0;

    destroyHls();
    const startAt = pendingSeekRef.current > 1 ? pendingSeekRef.current : -1;
    const hls = new Hls({
      startPosition: startAt,
      maxBufferLength: 60,
      maxMaxBufferLength: 180,
      backBufferLength: 300,
      startFragPrefetch: true,
      maxBufferHole: 0.5,
      nudgeMaxRetry: 10,
      fragLoadPolicy: {
        default: {
          maxTimeToFirstByteMs: 45000,
          maxLoadTimeMs: 120000,
          timeoutRetry: {
            maxNumRetry: 4,
            retryDelayMs: 500,
            maxRetryDelayMs: 4000,
          },
          errorRetry: {
            maxNumRetry: 6,
            retryDelayMs: 1000,
            maxRetryDelayMs: 8000,
          },
        },
      },
    });
    hlsRef.current = hls;

    hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
      if (!live) return;
      manifestParsed = true;
      const levels: QualityOption[] = (data.levels ?? [])
        .map((level, index) => ({
          index,
          height: level.height || 0,
          label: level.height ? `${level.height}p` : (level.name || `Track ${index + 1}`),
        }))
        .sort((a, b) => b.height - a.height);

      setQualityLevels(levels);
      setSelectedQuality(-1);
      setReady(true);
      setError("");
      video.playbackRate = Number(speedRef.current);
      if (pendingSeekRef.current > 1) {
        const resumeAt = pendingSeekRef.current;
        pendingSeekRef.current = 0;
        video.currentTime = resumeAt;
        setCurrentTime(resumeAt);
      }
      void startPlayback(video, () => live);
    });

    hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
      if (!live) return;
      const switched = hls.levels[data.level];
      setActiveAutoHeight(switched?.height || null);
    });

    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (!live || !data.fatal) return;

      if (!manifestParsed) {
        destroyHls();
        setQualityLevels([]);
        setSelectedQuality(-1);
        setHlsSource("");
        setFallbackSource(activeUrl);
        return;
      }

      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 4) {
        networkRetries += 1;
        hls.startLoad();
        return;
      }

      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 3) {
        mediaRetries += 1;
        hls.recoverMediaError();
        return;
      }

      destroyHls();
      setError("This HLS video stream stopped responding. Retry or close to clean the cache.");
    });

    hls.attachMedia(video);
    hls.loadSource(hlsSource);

    return () => {
      live = false;
      if (hlsRef.current === hls) {
        hls.destroy();
        hlsRef.current = null;
      } else {
        hls.destroy();
      }
    };
  }, [hlsSource, closed, needsReopen, activeUrl, destroyHls, startPlayback]);

  // Autoplay when using plain /stream/ fallback source.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || closed || needsReopen || !fallbackSource) return;
    let live = true;
    video.playbackRate = Number(speedRef.current);
    void startPlayback(video, () => live);
    return () => { live = false; };
  }, [fallbackSource, closed, needsReopen, startPlayback]);

  const togglePlayback = useCallback(async () => {
    const video = videoRef.current;
    if (!video) return;
    bumpControlsVisibility();
    if (video.paused) {
      try {
        await video.play();
        setBlocked(false);
        setMutedAutoplay(false);
        showOsd("Playing");
      } catch {
        setError("The browser could not start this stream. Close it and ask Dione to reopen the video.");
      }
    } else {
      video.pause();
      setControlsVisible(true);
      persistProgress(video.currentTime, video.duration || duration, { force: true });
      showOsd("Paused");
    }
  }, [bumpControlsVisibility, duration, persistProgress, showOsd]);

  const closeAndClean = async () => {
    const video = videoRef.current;
    const savedAt = video && Number.isFinite(video.currentTime) ? video.currentTime : savedResumeTime;
    const savedDur = video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;
    if (savedAt > 0 || savedDur > 0) {
      persistProgress(savedAt, savedDur, { force: true });
    }
    video?.pause();
    destroyHls();
    if (video) {
      video.removeAttribute("src");
      video.load();
    }
    if (activeUrl && activeSessionId) {
      try {
        const stream = new URL(activeUrl);
        const response = await fetch(`${stream.origin}/stop/${activeSessionId}`, { method: "GET", mode: "cors", cache: "no-store" });
        if (!response.ok && response.status !== 404 && !sourceUrl) {
          throw new Error("The player service did not confirm cache cleanup.");
        }
      } catch {
        if (!sourceUrl) {
          setError("I couldn’t confirm that the cache was removed. Try Close & clean again.");
          return;
        }
      }
      try {
        const endedIds = JSON.parse(localStorage.getItem(CLOSED_PLAYER_KEY) ?? "[]") as unknown;
        const ids = Array.isArray(endedIds) ? endedIds.filter((id): id is string => typeof id === "string") : [];
        localStorage.setItem(CLOSED_PLAYER_KEY, JSON.stringify([...new Set([...ids, activeSessionId])].slice(-100)));
        window.dispatchEvent(new Event(CLOSED_PLAYER_EVENT));
      } catch {
        // The server cleanup still runs when browser storage is unavailable.
      }
    }
    setHlsSource("");
    setFallbackSource("");
    setReady(false);
    setBuffering(false);
    setPlaying(false);
    setReopened(false);
    setClosedOverride(true);
  };

  const reopenFromHistory = async (resetStart = false) => {
    if (!sourceUrl || reopening) return;
    const resumeAt = resetStart ? 0 : Math.max(0, savedResumeTime);
    setReopening(true);
    setError("");
    setReady(false);
    setBuffering(false);
    destroyHls();
    setHlsSource("");
    setFallbackSource("");
    setQualityLevels([]);
    setSelectedQuality(-1);
    setPreparingStage(resumeAt > 2 ? `Resuming at ${formatClock(resumeAt)}…` : "Reopening stream…");

    try {
      const response = await fetch("/api/player/reopen", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceUrl,
          quality: activeQualityHint,
          startTime: resumeAt,
          reset: resetStart,
        }),
      });
      const data = await response.json() as { ok?: boolean; error?: string; artifact?: SkillGuiArtifact };
      if (!response.ok || !data.ok || !data.artifact?.url || !data.artifact?.sessionId) {
        throw new Error(data.error || "Could not reopen this video.");
      }

      pendingSeekRef.current = resumeAt > 1 ? resumeAt : 0;
      if (resetStart) {
        setSavedResumeTime(0);
        setCurrentTime(0);
      }
      setActiveUrl(data.artifact.url);
      setActiveSessionId(data.artifact.sessionId);
      if (data.artifact.quality) setActiveQualityHint(data.artifact.quality);
      if (data.artifact.label) setStreamTitle(data.artifact.label);
      setReopened(true);
      setClosedOverride(false);
      setNeedsReopen(false);
      setRetryToken((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not reopen this video.");
    } finally {
      setReopening(false);
    }
  };

  const changeSpeed = useCallback((value: string, withOsd = true) => {
    speedRef.current = value;
    setSpeed(value);
    if (videoRef.current) videoRef.current.playbackRate = Number(value);
    if (withOsd) showOsd(`Speed: ${value === "1" ? "1×" : `${value}×`}`);
  }, [showOsd]);

  const changeQuality = useCallback((levelValue: string) => {
    const nextLevel = Number(levelValue);
    setSelectedQuality(nextLevel);
    if (hlsRef.current) {
      hlsRef.current.nextLevel = nextLevel;
    }
    if (nextLevel === -1) {
      setActiveQualityHint("best");
      showOsd("Quality: Auto");
    } else {
      const option = qualityLevels.find((q) => q.index === nextLevel);
      if (option?.label) setActiveQualityHint(option.label);
      showOsd(`Quality: ${option ? option.label : `Level ${nextLevel}`}`);
    }
  }, [qualityLevels, showOsd]);

  const seekBy = useCallback((deltaSeconds: number) => {
    const video = videoRef.current;
    if (!video || !hasActiveStream) return;
    bumpControlsVisibility();
    const maxTime = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : (duration || Infinity);
    const target = Math.min(maxTime, Math.max(0, video.currentTime + deltaSeconds));
    video.currentTime = target;
    setCurrentTime(target);
    persistProgress(target, video.duration || duration, { force: true });
    const sign = deltaSeconds >= 0 ? `+${deltaSeconds}s` : `${deltaSeconds}s`;
    showOsd(`Seek ${sign} · ${formatClock(target)}`);
  }, [bumpControlsVisibility, duration, hasActiveStream, persistProgress, showOsd]);

  const adjustVolume = useCallback((delta: number) => {
    const video = videoRef.current;
    if (!video) return;
    bumpControlsVisibility();
    const base = video.muted ? 0 : video.volume;
    const next = Math.min(1, Math.max(0, Math.round((base + delta) * 100) / 100));
    video.volume = next;
    video.muted = next === 0;
    setVolume(next);
    setMuted(video.muted);
    setMutedAutoplay(false);
    showOsd(video.muted ? "Muted" : `Volume: ${Math.round(next * 100)}%`);
  }, [bumpControlsVisibility, showOsd]);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    bumpControlsVisibility();
    video.muted = !video.muted;
    if (!video.muted && video.volume === 0) {
      video.volume = 0.5;
      setVolume(0.5);
    }
    setMuted(video.muted);
    setMutedAutoplay(false);
    showOsd(video.muted ? "Muted" : `Volume: ${Math.round(video.volume * 100)}%`);
  }, [bumpControlsVisibility, showOsd]);

  const toggleLoop = useCallback(() => {
    bumpControlsVisibility();
    setLoop((prev) => {
      const next = !prev;
      showOsd(next ? "Loop: On" : "Loop: Off");
      return next;
    });
  }, [bumpControlsVisibility, showOsd]);

  const retryStream = async () => {
    if (!activeUrl || !activeSessionId || retrying) return;
    setRetrying(true);
    setError("");
    setReady(false);
    setBuffering(false);
    destroyHls();
    setHlsSource("");
    setFallbackSource("");
    setQualityLevels([]);
    setSelectedQuality(-1);
    setPreparingStage("Retrying the stream…");
    try {
      const stream = new URL(activeUrl);
      const response = await fetch(`${stream.origin}/retry/${activeSessionId}`, { cache: "no-store" });
      const result = await response.json() as { error?: string };
      if (!response.ok) {
        if (response.status === 404 && sourceUrl) {
          await reopenFromHistory(false);
          return;
        }
        throw new Error(result.error || "Could not retry this stream.");
      }
      setRetryToken((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not retry this stream.");
    } finally {
      setRetrying(false);
    }
  };

  const toggleFullscreen = useCallback(() => {
    const frame = frameRef.current;
    if (!frame) return;
    bumpControlsVisibility();
    if (document.fullscreenElement === frame) {
      void document.exitFullscreen();
      showOsd("Windowed");
      return;
    }
    const elements: Array<{ element: HTMLElement; top: number; left: number }> = [];
    let parent = frame.parentElement;
    while (parent) {
      if (parent.scrollHeight > parent.clientHeight || parent.scrollWidth > parent.clientWidth) {
        elements.push({ element: parent, top: parent.scrollTop, left: parent.scrollLeft });
      }
      parent = parent.parentElement;
    }
    scrollSnapshot.current = { elements, x: window.scrollX, y: window.scrollY };
    void frame.requestFullscreen().then(() => {
      showOsd("Fullscreen");
    }).catch(() => {
      scrollSnapshot.current = null;
    });
  }, [bumpControlsVisibility, showOsd]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    const target = event.target;
    if (
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      (target instanceof HTMLInputElement && target.type !== "range")
    ) {
      return;
    }

    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;

    if (event.code === "Space" || key === "k") {
      event.preventDefault();
      if (hasActiveStream) void togglePlayback();
      return;
    }
    if (key === "ArrowLeft") {
      event.preventDefault();
      seekBy(-5);
      return;
    }
    if (key === "ArrowRight") {
      event.preventDefault();
      seekBy(5);
      return;
    }
    if (key === "j") {
      event.preventDefault();
      seekBy(-10);
      return;
    }
    if (key === "l") {
      event.preventDefault();
      seekBy(10);
      return;
    }
    if (key === "ArrowUp") {
      event.preventDefault();
      adjustVolume(0.1);
      return;
    }
    if (key === "ArrowDown") {
      event.preventDefault();
      adjustVolume(-0.1);
      return;
    }
    if (key === "m") {
      event.preventDefault();
      toggleMute();
      return;
    }
    if (key === "f") {
      event.preventDefault();
      toggleFullscreen();
      return;
    }
    if (key === "[" || key === "]") {
      event.preventDefault();
      const delta = key === "[" ? -0.25 : 0.25;
      const next = Math.min(2, Math.max(0.5, Math.round((Number(speed) + delta) * 100) / 100));
      changeSpeed(String(next));
    }
  };

  if (closed && !sourceUrl) {
    return (
      <section className="flex min-h-36 items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-zinc-950 px-4 py-4 text-zinc-200 dark:border-zinc-800" aria-label="Closed local video player">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{streamTitle}</p>
          <p className="mt-1 text-xs text-zinc-400">Playback closed and cached chunks removed.</p>
        </div>
        <X className="h-4 w-4 shrink-0 text-zinc-500" />
      </section>
    );
  }

  if (showSavedHistoryCard) {
    const hasResumePoint = savedResumeTime >= 3;
    const progressPct = duration > 0 ? Math.min(100, Math.max(0, (savedResumeTime / duration) * 100)) : 0;

    return (
      <section
        className="col-span-full mx-auto w-full max-w-2xl overflow-hidden rounded-2xl border border-zinc-700/80 bg-[#0c0e12] text-zinc-100 shadow-xl"
        aria-label={`Saved video player: ${streamTitle}`}
      >
        <div className="flex items-start gap-3 px-4 py-3.5">
          <span className="mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-violet-500/15 text-violet-300">
            <History className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <h3 className="truncate text-sm font-semibold text-zinc-100">{streamTitle}</h3>
              {sourceUrl && (
                <a
                  href={sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Open source video on YouTube"
                  className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-zinc-400 hover:bg-white/10 hover:text-zinc-200 transition-colors"
                >
                  <span>Source</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            <p className="mt-0.5 text-xs text-zinc-400">
              {hasResumePoint
                ? `Saved in history · Left off at ${formatClock(savedResumeTime)}${duration > 0 ? ` / ${formatClock(duration)}` : ""}`
                : `Saved in history · Ready to stream${duration > 0 ? ` (${formatClock(duration)})` : ""}`}
            </p>

            {duration > 0 && hasResumePoint && (
              <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-violet-500 transition-all"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            )}

            {error && (
              <p role="alert" className="mt-2 rounded-lg bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-200">
                {error}
              </p>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={reopening}
                onClick={() => void reopenFromHistory(false)}
                className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-violet-500 disabled:opacity-50"
              >
                {reopening ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" />
                )}
                <span>
                  {reopening
                    ? preparingStage
                    : hasResumePoint
                      ? `Resume from ${formatClock(savedResumeTime)}`
                      : "Play video"}
                </span>
              </button>

              {hasResumePoint && !reopening && (
                <button
                  type="button"
                  onClick={() => void reopenFromHistory(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-white/10"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Start from 0:00</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </section>
    );
  }

  const shouldShowControls =
    controlsVisible || !playing || !ready || buffering || blocked || Boolean(error) || ended;

  return (
    <>

    <div ref={anchorRef} className="col-span-full relative mx-auto aspect-video w-full max-w-2xl">
      {isMiniVideo && (
        <div className="flex h-full w-full items-center justify-center rounded-2xl border border-dashed border-white/15 bg-black/30 text-xs text-zinc-400">
          Playing in floating mini-player · scroll up or click ⤢
        </div>
      )}
    <section
      ref={frameRef}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onMouseMove={bumpControlsVisibility}
      onMouseEnter={bumpControlsVisibility}
      onTouchStart={bumpControlsVisibility}
      onMouseLeave={() => {
        if (playing && !controlsHoveredRef.current) setControlsVisible(false);
      }}
      onMouseDown={(event) => {
        if (!(event.target instanceof HTMLSelectElement) && !(event.target instanceof HTMLInputElement)) {
          frameRef.current?.focus({ preventScroll: true });
        }
      }}
      style={isMiniVideo ? (miniPos ? { position: "fixed", left: miniPos.x, top: miniPos.y, right: "auto", bottom: "auto", zIndex: 9990 } : { position: "fixed", right: 20, bottom: 72, zIndex: 9990 }) : undefined}
      className={`col-span-full overflow-hidden bg-black text-zinc-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/70 ${
        isFullscreen
          ? `fixed inset-0 z-[9999] h-[100dvh] w-[100vw] max-w-none rounded-none border-0 shadow-none ${shouldShowControls ? "" : "cursor-none"}`
          : isMiniVideo
            ? `fixed z-[9990] aspect-video w-[min(92vw,340px)] rounded-2xl border border-white/20 shadow-2xl ${miniPos ? "" : "bottom-5 right-5"}`
            : "relative mx-auto aspect-video w-full max-w-2xl rounded-2xl border border-zinc-700/80 shadow-xl"
      }`}
      aria-label={`Local video player: ${streamTitle}`}
    >
      {isMiniVideo && (
        <div onPointerDown={(e) => e.stopPropagation()} className="absolute inset-x-0 bottom-0 z-30 flex items-center gap-2 bg-gradient-to-t from-black/85 to-transparent px-2.5 pb-1.5 pt-4">
          <button type="button" onClick={() => { void togglePlayback(); }} className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25">
            {playing ? <Pause className="h-3 w-3 fill-current" /> : <Play className="ml-0.5 h-3 w-3 fill-current" />}
          </button>
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/25">
            <div className="h-full bg-violet-400" style={{ width: `${duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0}%` }} />
          </div>
          <span className="shrink-0 text-[10px] tabular-nums text-white/80">{`${Math.floor(currentTime / 60)}:${String(Math.floor(currentTime % 60)).padStart(2, "0")}`}</span>
        </div>
      )}
      {isMiniVideo && (
        <div
          onPointerDown={startMiniDrag}
          onPointerMove={moveMiniDrag}
          onPointerUp={endMiniDrag}
          onPointerCancel={endMiniDrag}
          className="absolute inset-x-0 top-0 z-30 flex cursor-grab items-center justify-between gap-2 bg-gradient-to-b from-black/85 to-transparent px-2.5 py-1.5 active:cursor-grabbing"
        >
          <span className="truncate text-[11px] font-medium text-white/95">⋮⋮ {streamTitle}</span>
          <div className="flex shrink-0 items-center gap-1" onPointerDown={(e) => e.stopPropagation()}>
            <button type="button" onClick={() => setPlayerMode("music")} title="Switch to Music disc" className="rounded-md bg-white/15 px-1.5 py-0.5 text-[10px] hover:bg-white/25">♪</button>
            <button type="button" onClick={() => { setMiniPos(null); frameRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }); }} title="Back to player" className="rounded-md bg-white/15 px-1.5 py-0.5 text-[10px] hover:bg-white/25">⤢</button>
            <button type="button" onClick={() => { videoRef.current?.pause(); }} title="Pause" className="rounded-md bg-white/15 px-1.5 py-0.5 text-[10px] hover:bg-rose-500/40">×</button>
          </div>
        </div>
      )}
      <video
        ref={videoRef}
        src={fallbackSource || undefined}
        preload={fallbackSource ? "metadata" : "none"}
        playsInline
        loop={loop}
        className="h-full w-full bg-black object-contain"
        onClick={() => { if (draggedRef.current) { draggedRef.current = false; return; } void togglePlayback(); }}
        onLoadedMetadata={(event) => {
          const vid = event.currentTarget;
          if (pendingSeekRef.current > 1 && fallbackSource) {
            const resumeAt = pendingSeekRef.current;
            pendingSeekRef.current = 0;
            vid.currentTime = resumeAt;
            setCurrentTime(resumeAt);
          }
          if (Number.isFinite(vid.duration) && vid.duration > 0) {
            setDuration(vid.duration);
          }
          setReady(true);
        }}
        onCanPlay={() => { setReady(true); setBuffering(false); setError(""); }}
        onWaiting={() => { if (ready) setBuffering(true); }}
        onPlaying={() => { setPlaying(true); setBuffering(false); setEnded(false); setBlocked(false); bumpControlsVisibility(); }}
        onTimeUpdate={(event) => {
          const vid = event.currentTarget;
          setCurrentTime(vid.currentTime);
          setBuffering(false);
          if (vid.currentTime > 1) {
            persistProgress(vid.currentTime, vid.duration || duration);
          }
        }}
        onDurationChange={(event) => {
          if (Number.isFinite(event.currentTarget.duration) && event.currentTarget.duration > 0) {
            setDuration(event.currentTarget.duration);
          }
        }}
        onVolumeChange={(event) => {
          setVolume(event.currentTarget.volume);
          setMuted(event.currentTarget.muted);
        }}
        onPlay={() => {
          setPlaying(true);
          setEnded(false);
          setBlocked(false);
          bumpControlsVisibility();
          frameRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        }}
        onPause={() => {
          setPlaying(false);
          setBuffering(false);
          setControlsVisible(true);
          const vid = videoRef.current;
          if (vid && vid.currentTime > 0) {
            persistProgress(vid.currentTime, vid.duration || duration, { force: true });
          }
        }}
        onEnded={() => {
          if (loop && videoRef.current) {
            videoRef.current.currentTime = 0;
            void videoRef.current.play().catch(() => {});
            return;
          }
          setPlaying(false);
          setBuffering(false);
          setEnded(true);
          setControlsVisible(true);
        }}
        onError={() => {
          if (!hlsRef.current && fallbackSource) {
            setError("This video stream stopped responding. Close it to clean the cache, then ask Dione to reopen it.");
          }
        }}
      />

      {/* Top overlay header (fades out during playback like YouTube) */}
      <header
        onMouseEnter={() => { controlsHoveredRef.current = true; setControlsVisible(true); }}
        onMouseLeave={() => { controlsHoveredRef.current = false; bumpControlsVisibility(); }}
        className={`absolute top-0 inset-x-0 z-20 flex items-center gap-3 bg-gradient-to-b from-black/85 via-black/45 to-transparent px-3.5 pt-2.5 pb-6 transition-opacity duration-300 sm:px-4 ${
          shouldShowControls ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
      >
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-violet-500/20 text-violet-300 backdrop-blur-xs">
          <Play className="h-4 w-4 fill-current" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold text-white drop-shadow-xs">{streamTitle}</h3>
          <p className="truncate text-[10px] text-zinc-300/80">
            {hasActiveStream ? "Local stream · temporary chunk cache" : error ? "Stream could not be opened" : preparingStage}
          </p>
        </div>
        <button
          type="button"
          onClick={closeAndClean}
          aria-label="Close player and remove cached video"
          title="Close and clean cache"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-black/30 text-zinc-200 transition hover:bg-white/15 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </header>

      {/* Top-left mpv OSD toast */}
      {osdMessage && (
        <div
          aria-live="polite"
          className="pointer-events-none absolute top-14 left-3.5 z-30 rounded-lg border border-white/10 bg-black/75 px-2.5 py-1 text-xs font-medium text-zinc-100 shadow-md backdrop-blur-xs"
        >
          {osdMessage}
        </div>
      )}

      {/* Center overlay for preparing / buffering / autoplay blocked / errors */}
      {(!ready || buffering || blocked || error) && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/25 p-4 text-center pointer-events-none">
          <div className="pointer-events-auto">
            {error ? (
              <div className="flex max-w-lg flex-col items-center gap-3 rounded-xl bg-black/80 px-4 py-3 text-sm text-rose-200 backdrop-blur">
                <p role="alert">{error}</p>
                <div className="flex items-center gap-2">
                  {(error.includes("403") || error.includes("Could not open this YouTube stream") || error.includes("HLS")) && (
                    <button
                      type="button"
                      onClick={() => void retryStream()}
                      disabled={retrying}
                      className="inline-flex items-center gap-2 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/15 disabled:opacity-50"
                    >
                      <RotateCcw className={`h-3.5 w-3.5 ${retrying ? "animate-spin" : ""}`} />
                      {retrying ? "Retrying…" : "Retry stream"}
                    </button>
                  )}
                  {sourceUrl && (
                    <button
                      type="button"
                      onClick={() => void reopenFromHistory(false)}
                      disabled={reopening}
                      className="inline-flex items-center gap-2 rounded-lg bg-violet-600/90 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      Reopen
                    </button>
                  )}
                </div>
              </div>
            ) : blocked ? (
              <button
                type="button"
                onClick={() => { void togglePlayback(); }}
                className="flex flex-col items-center gap-2 rounded-2xl bg-black/60 px-5 py-4 text-sm font-medium text-white backdrop-blur transition hover:bg-black/80"
              >
                <span className="grid h-12 w-12 place-items-center rounded-full bg-violet-600 shadow-lg">
                  <Play className="ml-0.5 h-5 w-5 fill-current" />
                </span>
                Play video
              </button>
            ) : (
              <div className="flex items-center gap-2 rounded-xl bg-black/65 px-4 py-2.5 text-sm text-zinc-100 backdrop-blur" role="status">
                <Loader2 className="h-4 w-4 animate-spin text-violet-300" />
                {buffering ? "Buffering next chunk…" : hasActiveStream ? "Buffering the first video chunk…" : preparingStage}
              </div>
            )}
          </div>
        </div>
      )}

      <DownloadsLibraryModal
        open={downloadsOpen}
        onClose={() => setDownloadsOpen(false)}
        onReopen={() => setDownloadsOpen(true)}
        initialFilename={downloadedMatch?.filename}
        onDownloadsChange={(next) => setDownloads(next)}
      />

      {!isInView && !closed && !needsReopen && playerMode === "music" && ready && (
        <MiniDiscPlayer
          title={streamTitle}
          thumbnailUrl={currentThumbnail}
          playing={playing}
          currentTime={currentTime}
          duration={duration}
          mode={playerMode}
          onToggleMode={() => setPlayerMode((m) => (m === "music" ? "video" : "music"))}
          onTogglePlay={() => { void togglePlayback(); }}
          onSeek={(next) => {
            if (videoRef.current) videoRef.current.currentTime = next;
            setCurrentTime(next);
          }}
          loop={loop}
          onToggleLoop={() => setLoop((v) => !v)}
          onExpand={() => frameRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })}
          expandLabel="Player"
          onClose={() => { videoRef.current?.pause(); }}
        />
      )}

      {recsOpen && (
        <div
          className={`absolute right-3 top-14 z-40 flex max-h-[68%] w-72 max-w-[85vw] flex-col overflow-hidden rounded-2xl border border-white/15 bg-black/75 text-zinc-100 shadow-2xl backdrop-blur-xl ${
            isFullscreen ? "top-16 max-h-[74%]" : ""
          }`}
        >
          <div className="flex items-center justify-between border-b border-white/10 px-3 py-2 text-xs font-semibold">
            <span>Up Next · 0 tokens</span>
            <button type="button" onClick={() => setRecsOpen(false)} className="rounded-full px-1.5 text-sm opacity-70 hover:opacity-100">×</button>
          </div>
          <div className="overflow-y-auto p-1.5 space-y-1">
            {recsBusy && <div className="p-3 text-center text-xs opacity-65">Finding related…</div>}
            {!recsBusy && recs.length === 0 && <div className="p-3 text-center text-xs opacity-60">No related items found.</div>}
            {recs.map((item, idx) => (
              <a
                key={`${item.url}-${idx}`}
                href={item.url}
                target="_blank"
                rel="noreferrer"
                className="block rounded-xl px-2.5 py-2 text-left transition hover:bg-white/10"
              >
                <div className="truncate text-xs font-medium">{item.label}</div>
                {item.description && <div className="truncate text-[10px] opacity-60">{item.description}</div>}
              </a>
            ))}
          </div>
        </div>
      )}

      {/* Bottom overlay control bar (YouTube-style fade & hover reveal) */}
      <div style={isMiniVideo ? { display: "none" } : undefined}
        onMouseEnter={() => { controlsHoveredRef.current = true; setControlsVisible(true); }}
        onMouseLeave={() => { controlsHoveredRef.current = false; bumpControlsVisibility(); }}
        className={`absolute bottom-0 inset-x-0 z-20 space-y-1.5 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-3.5 pt-8 pb-2.5 transition-opacity duration-300 sm:px-4 ${
          shouldShowControls ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
      >
        <div className="flex items-center gap-2 text-[11px] text-zinc-200">
          <span className="w-11 shrink-0 text-right tabular-nums drop-shadow-xs">{formatClock(currentTime)}</span>
          <input
            aria-label="Seek video"
            type="range"
            min={0}
            max={Math.max(0, duration || 0)}
            step="0.1"
            value={Math.min(currentTime, duration || currentTime)}
            disabled={!ready}
            onChange={(event) => {
              const next = Number(event.target.value);
              if (videoRef.current) videoRef.current.currentTime = next;
              setCurrentTime(next);
              persistProgress(next, duration, { force: true });
            }}
            className="h-1.5 min-w-0 flex-1 cursor-pointer accent-violet-500 disabled:cursor-wait"
          />
          <span className="w-11 shrink-0 tabular-nums drop-shadow-xs">{formatClock(duration)}</span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => { void togglePlayback(); }}
            aria-label={playing ? "Pause video" : "Play video"}
            disabled={!hasActiveStream}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-zinc-100 transition hover:bg-white/15 hover:text-white disabled:cursor-wait disabled:opacity-40"
          >
            {playing ? <Pause className="h-4 w-4 fill-current" /> : <Play className="ml-0.5 h-4 w-4 fill-current" />}
          </button>

          {ended && !loop && (
            <button
              type="button"
              onClick={() => {
                if (videoRef.current) {
                  videoRef.current.currentTime = 0;
                  void togglePlayback();
                }
              }}
              aria-label="Replay video"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-zinc-200 hover:bg-white/15"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            onClick={toggleLoop}
            aria-pressed={loop}
            aria-label={loop ? "Disable loop" : "Loop video"}
            title={loop ? "Loop video: On" : "Loop video: Off"}
            className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg transition ${
              loop
                ? "bg-violet-500/30 text-violet-200 ring-1 ring-violet-400/60"
                : "text-zinc-200 hover:bg-white/15 hover:text-white"
            }`}
          >
            <Repeat className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? "Unmute video" : "Mute video"}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-zinc-200 hover:bg-white/15"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>

          <input
            aria-label="Video volume"
            type="range"
            min={0}
            max={1}
            step="0.01"
            value={muted ? 0 : volume}
            onChange={(event) => {
              const next = Number(event.target.value);
              if (videoRef.current) {
                videoRef.current.volume = next;
                videoRef.current.muted = next === 0;
              }
              setVolume(next);
              setMuted(next === 0);
              setMutedAutoplay(false);
              showOsd(next === 0 ? "Muted" : `Volume: ${Math.round(next * 100)}%`);
            }}
            className="hidden h-1 w-20 cursor-pointer accent-violet-500 sm:block"
          />

          {sourceUrl && (
            <button
              type="button"
              onClick={() => {
                if (isAlreadyDownloaded) {
                  setDownloadsOpen(true);
                  setControlsVisible(true);
                  return;
                }
                void startVideoDownload();
              }}
              disabled={!isAlreadyDownloaded && (!ready || downloadStarting || Boolean(downloadJobId))}
              aria-label={isAlreadyDownloaded ? "Downloaded — open library" : downloadJobId ? "Video download in progress" : "Save video to downloads"}
              title={isAlreadyDownloaded ? "Already saved in Downloads — click to play or manage" : downloadJobId ? "Video download in progress" : "Save video to downloads folder"}
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2 text-[11px] transition disabled:cursor-wait disabled:opacity-50 ${
                isAlreadyDownloaded
                  ? "bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 hover:text-emerald-200"
                  : "text-zinc-200 hover:bg-white/15 hover:text-white"
              }`}
            >
              {downloadStarting || downloadJobId ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : isAlreadyDownloaded ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">
                {downloadJobId ? "Downloading…" : downloadStarting ? "Starting…" : isAlreadyDownloaded ? "Downloaded" : "Download"}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => { setDownloadsOpen(true); setControlsVisible(true); }}
            aria-label="Open downloads library"
            title="Open Downloads Library"
            className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg transition ${downloadsOpen ? "bg-violet-500/25 text-violet-200" : "text-zinc-200 hover:bg-white/15 hover:text-white"}`}
          >
            <FolderDown className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              setPlayerMode((m) => (m === "music" ? "video" : "music"));
              showOsd(playerMode === "music" ? "Video mode (pauses when away)" : "Music mode (keeps playing)");
            }}
            aria-label={playerMode === "music" ? "Switch to video mode" : "Switch to music mode"}
            title={playerMode === "music" ? "Music mode — keeps playing when you scroll or switch tabs" : "Video mode — pauses automatically when you scroll or leave"}
            className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] font-medium transition ${
              playerMode === "music"
                ? "bg-violet-500/25 text-violet-200 hover:bg-violet-500/35"
                : "text-zinc-200 hover:bg-white/15 hover:text-white"
            }`}
          >
            {playerMode === "music" ? <Headphones className="h-3.5 w-3.5" /> : <Video className="h-3.5 w-3.5" />}
            <span className="hidden md:inline">{playerMode === "music" ? "Music" : "Video"}</span>
          </button>

          <span className="flex-1" />

          {qualityLevels.length > 0 && (
            <>
              <label className="sr-only" htmlFor={`player-quality-${activeSessionId}`}>Video quality</label>
              <select
                id={`player-quality-${activeSessionId}`}
                value={String(selectedQuality)}
                onChange={(event) => changeQuality(event.target.value)}
                onFocus={() => { controlsHoveredRef.current = true; setControlsVisible(true); }}
                onBlur={() => { controlsHoveredRef.current = false; bumpControlsVisibility(); }}
                aria-label="Video quality"
                className="rounded-md border border-white/15 bg-black/70 px-2 py-1 text-[11px] text-zinc-100 outline-none backdrop-blur-xs hover:bg-black/85"
              >
                <option value="-1">
                  {selectedQuality === -1 && activeAutoHeight ? `Auto (${activeAutoHeight}p)` : "Auto"}
                </option>
                {qualityLevels.map((level) => (
                  <option key={level.index} value={String(level.index)}>
                    {level.label}
                  </option>
                ))}
              </select>
            </>
          )}

          <label className="sr-only" htmlFor={`player-speed-${activeSessionId}`}>Playback speed</label>
          <select
            id={`player-speed-${activeSessionId}`}
            value={speed}
            onChange={(event) => changeSpeed(event.target.value)}
            onFocus={() => { controlsHoveredRef.current = true; setControlsVisible(true); }}
            onBlur={() => { controlsHoveredRef.current = false; bumpControlsVisibility(); }}
            className="rounded-md border border-white/15 bg-black/70 px-2 py-1 text-[11px] text-zinc-100 outline-none backdrop-blur-xs hover:bg-black/85"
          >
            {SPEED_OPTIONS.map((value) => (
              <option key={value} value={value}>
                {value === "1" ? "1×" : `${value}×`}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => { void loadUpNext(); }}
            className={`hidden h-8 shrink-0 items-center rounded-lg px-2.5 text-[11px] font-medium transition sm:inline-flex ${
              recsOpen ? "bg-violet-500/35 text-violet-100 ring-1 ring-violet-400/60" : "bg-white/10 text-zinc-100 hover:bg-white/20"
            }`}
          >
            Up Next
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? "Exit full screen" : "Full screen"}
            title={isFullscreen ? "Exit full screen" : "Full screen"}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-zinc-200 hover:bg-white/15"
          >
            {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={closeAndClean}
            className="hidden h-8 shrink-0 items-center gap-1.5 rounded-lg px-2 text-[11px] text-zinc-200 transition hover:bg-rose-500/20 hover:text-rose-200 sm:inline-flex"
          >
            <X className="h-3.5 w-3.5" />
            Close & clean
          </button>
        </div>

        {mutedAutoplay && <p className="text-center text-[10px] text-zinc-300/80">Playing muted · tap the volume button to hear audio.</p>}
        {!error && ended && !loop && <p className="text-center text-[10px] text-zinc-300/80">Finished · close the player when you’re done to remove its cached chunks.</p>}
      </div>
    </section>
    </div>
      <VideoDrawer
        sourceUrl={sourceUrl}
        videoId={currentVideoId}
        onSeek={(sec) => {
          if (videoRef.current) {
            videoRef.current.currentTime = sec;
            void videoRef.current.play().catch(() => {});
          }
        }}
        getCurrentTime={() => videoRef.current?.currentTime ?? 0}
      />
    </>
  );
}
