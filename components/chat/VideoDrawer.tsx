"use client";

import { useEffect, useState } from "react";
import {
  Bookmark,
  Captions,
  Copy,
  ExternalLink,
  Heart,
  Info,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  StickyNote,
  ThumbsUp,
  Trash2,
} from "lucide-react";

interface YtComment {
  id: string;
  author: string;
  authorThumb?: string;
  text: string;
  likeCount: number;
  timeText: string;
  isPinned?: boolean;
  isUploader?: boolean;
}

interface VideoMeta {
  title: string;
  channel: string;
  uploadDate: string;
  viewCount: number;
  likeCount: number;
  commentCount: number;
  description: string;
  comments: YtComment[];
}

interface LocalNote {
  id: string;
  text: string;
  atSeconds: number;
  createdAt: string;
}

function fmtCount(n: number): string {
  if (!n) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  return `${m}:${String(r).padStart(2, "0")}`;
}

function parseTimestamp(token: string): number {
  const parts = token.split(":").map(Number);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return 0;
}

function cleanLangLabel(code: string): string {
  const map: Record<string, string> = {
    en: "English",
    "en-IN": "EN · IN",
    "en-US": "EN · US",
    "en-GB": "EN · UK",
    hi: "Hindi",
    es: "Spanish",
    fr: "French",
    de: "German",
    ja: "Japanese",
    ko: "Korean",
  };
  return map[code] || code;
}

export function VideoDrawer({
  sourceUrl,
  videoId,
  onSeek,
  getCurrentTime,
}: {
  sourceUrl: string;
  videoId: string;
  onSeek?: (seconds: number) => void;
  getCurrentTime?: () => number;
}) {
  const isYt = Boolean(videoId);
  const [openTab, setOpenTab] = useState<null | "comments" | "info" | "notes" | "transcript">(null);
  const [sort, setSort] = useState<"top" | "new">("top");
  const [meta, setMeta] = useState<VideoMeta | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [liked, setLiked] = useState(false);
  const [saved, setSaved] = useState(false);
  const [draft, setDraft] = useState("");
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [notes, setNotes] = useState<LocalNote[]>([]);
  const [transcript, setTranscript] = useState<{
    lang: string;
    isAuto: boolean;
    availableLangs: string[];
    segments: { start: number; end: number; text: string }[];
  } | null>(null);
  const [txLoading, setTxLoading] = useState(false);
  const [txError, setTxError] = useState("");
  const [txSearch, setTxSearch] = useState("");
  const [txCopied, setTxCopied] = useState(false);

  const storageKey = videoId ? `hina_vid_${videoId}` : "";

  useEffect(() => {
    if (!isYt || !sourceUrl) return;
    let cancelled = false;
    fetch("/api/player/comments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: sourceUrl, metaOnly: true }),
    })
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled && data?.ok) {
          setMeta((prev) => ({ ...data, comments: prev?.comments ?? [] }));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isYt, sourceUrl]);

  useEffect(() => {
    if (!storageKey || typeof window === "undefined") return;
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      setLiked(Boolean(parsed.liked));
      setSaved(Boolean(parsed.saved));
      setNotes(Array.isArray(parsed.notes) ? parsed.notes : []);
    } catch {
      // ignore corrupted storage
    }
  }, [storageKey]);

  const persist = (next: { liked?: boolean; saved?: boolean; notes?: LocalNote[] }) => {
    if (!storageKey || typeof window === "undefined") return;
    localStorage.setItem(
      storageKey,
      JSON.stringify({
        liked: next.liked ?? liked,
        saved: next.saved ?? saved,
        notes: next.notes ?? notes,
      })
    );
  };

  const loadComments = async (targetSort: "top" | "new" = sort) => {
    if (!isYt || !sourceUrl) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/player/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: sourceUrl, sort: targetSort, limit: 25 }),
      });
      const data = await res.json();
      if (!data.ok) setError(data.error || "Could not load comments.");
      else setMeta(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setLoading(false);
    }
  };

  const loadTranscript = async (lang = "auto") => {
    if (!isYt || !sourceUrl) return;
    setTxLoading(true);
    setTxError("");
    try {
      const res = await fetch("/api/player/transcript", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: sourceUrl, lang }),
      });
      const data = await res.json();
      if (!data.ok) setTxError(data.error || "Could not load transcript.");
      else setTranscript(data);
    } catch (err) {
      setTxError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setTxLoading(false);
    }
  };

  const toggleTab = (tab: "comments" | "info" | "notes" | "transcript") => {
    const next = openTab === tab ? null : tab;
    setOpenTab(next);
    if (next === "transcript" && !transcript && !txLoading) void loadTranscript("auto");
    if (
      ((next === "comments" && (!meta || meta.comments.length === 0)) ||
        (next === "info" && !meta)) &&
      !loading
    ) {
      void loadComments(sort);
    }
  };

  const addNote = () => {
    const text = draft.trim();
    if (!text) return;
    const note: LocalNote = {
      id: `${Date.now()}`,
      text,
      atSeconds: getCurrentTime ? getCurrentTime() : 0,
      createdAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };
    const next = [note, ...notes];
    setNotes(next);
    setDraft("");
    persist({ notes: next });
  };

  const copyAndOpenYt = async () => {
    const text = draft.trim();
    if (text && navigator.clipboard) {
      await navigator.clipboard.writeText(text).catch(() => {});
      setCopiedNotice(true);
      setTimeout(() => setCopiedNotice(false), 2000);
    }
    window.open(sourceUrl, "_blank", "noopener,noreferrer");
  };

  if (!isYt) return null;

  const cleanLangs = (transcript?.availableLangs ?? []).filter(
    (c) => !c.startsWith("aa") && c !== "ab" && !c.includes("-orig")
  );

  const tabs: { id: "comments" | "transcript" | "info" | "notes"; label: string; icon: React.ReactNode; badge?: string }[] = [
    { id: "comments", label: "Comments", icon: <MessageSquare className="h-3.5 w-3.5" />, badge: meta?.commentCount ? fmtCount(meta.commentCount) : undefined },
    { id: "transcript", label: "Transcript", icon: <Captions className="h-3.5 w-3.5" /> },
    { id: "info", label: "Info", icon: <Info className="h-3.5 w-3.5" /> },
    { id: "notes", label: "Notes", icon: <StickyNote className="h-3.5 w-3.5" />, badge: notes.length ? String(notes.length) : undefined },
  ];

  return (
    <div className="mt-2.5 w-full overflow-hidden rounded-2xl border border-white/10 bg-[#0d0d16]/75 shadow-[0_8px_32px_rgba(0,0,0,0.35)] backdrop-blur-xl">
      {/* Row 1: Stats Left + Actions Right */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-[11px]">
        <div className="flex min-w-0 items-center gap-1.5 truncate text-white/65">
          {meta?.channel ? (
            <span className="truncate font-semibold text-white/95">{meta.channel}</span>
          ) : (
            <span className="text-white/45">YouTube Video</span>
          )}
          {meta?.viewCount ? (
            <>
              <span className="text-white/25">·</span>
              <span className="shrink-0">{fmtCount(meta.viewCount)} views</span>
            </>
          ) : null}
          {meta?.uploadDate ? (
            <>
              <span className="hidden text-white/25 sm:inline">·</span>
              <span className="hidden shrink-0 sm:inline">{meta.uploadDate}</span>
            </>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => {
              const next = !liked;
              setLiked(next);
              persist({ liked: next });
            }}
            title="Like in Dione"
            className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition ${
              liked ? "bg-rose-500/20 text-rose-300" : "bg-white/[0.06] text-white/75 hover:bg-white/10 hover:text-white"
            }`}
          >
            <Heart className={`h-3 w-3 ${liked ? "fill-current" : ""}`} />
            {meta?.likeCount ? <span>{fmtCount(meta.likeCount + (liked ? 1 : 0))}</span> : null}
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !saved;
              setSaved(next);
              persist({ saved: next });
            }}
            title="Bookmark video"
            className={`grid h-7 w-7 place-items-center rounded-full transition ${
              saved ? "bg-amber-500/20 text-amber-300" : "bg-white/[0.06] text-white/70 hover:bg-white/10 hover:text-white"
            }`}
          >
            <Bookmark className={`h-3 w-3 ${saved ? "fill-current" : ""}`} />
          </button>
          <a
            href={sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Open on YouTube"
            className="grid h-7 w-7 place-items-center rounded-full bg-white/[0.06] text-white/70 transition hover:bg-white/10 hover:text-white"
          >
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>

      {/* Row 2: Single-line Segmented Underline Tabs */}
      <div className="hina-no-scrollbar flex items-center gap-1 overflow-x-auto border-t border-white/[0.07] px-2">
        {tabs.map((t) => {
          const active = openTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => toggleTab(t.id)}
              className={`relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-2 text-[12px] font-medium transition ${
                active ? "text-white" : "text-white/55 hover:text-white/85"
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
              {t.badge && (
                <span className={`rounded-full px-1.5 py-0.5 text-[10px] leading-none ${active ? "bg-violet-500/35 text-violet-100" : "bg-white/[0.07] text-white/55"}`}>
                  {t.badge}
                </span>
              )}
              {active && <span className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-violet-400" />}
            </button>
          );
        })}
      </div>

      {/* Expandable Drawer Content */}
      {openTab && (
        <div className="border-t border-white/[0.07] bg-black/20 p-3 text-xs text-white/85">
          {openTab === "comments" && (
            <div className="space-y-3">
              <div className="rounded-xl border border-white/10 bg-white/[0.04] p-2.5">
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  rows={2}
                  placeholder="Write a timestamped note or draft a comment for YouTube..."
                  className="w-full resize-none bg-transparent text-[12px] text-white placeholder:text-white/35 focus:outline-none"
                />
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <span className="truncate text-[10px] text-white/40">
                    {copiedNotice ? "Copied! Paste it on YouTube." : "Saves locally at current timestamp"}
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={addNote}
                      disabled={!draft.trim()}
                      className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-white/20 disabled:opacity-35"
                    >
                      <Send className="h-3 w-3" /> Save
                    </button>
                    <button
                      type="button"
                      onClick={() => void copyAndOpenYt()}
                      className="inline-flex items-center gap-1 rounded-full bg-violet-500/80 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-violet-500"
                    >
                      <ExternalLink className="h-3 w-3" /> {draft.trim() ? "Copy & YT" : "YT"}
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <div className="inline-flex rounded-full bg-white/[0.06] p-0.5">
                  {(["top", "new"] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        setSort(s);
                        void loadComments(s);
                      }}
                      className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                        sort === s ? "bg-violet-500/40 text-white" : "text-white/55 hover:text-white"
                      }`}
                    >
                      {s === "top" ? "Top" : "Newest"}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => void loadComments(sort)}
                  disabled={loading}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] text-white/55 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-40"
                >
                  <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} /> Refresh
                </button>
              </div>

              {loading && (
                <div className="flex items-center justify-center gap-2 py-6 text-white/55">
                  <Loader2 className="h-4 w-4 animate-spin" /> Loading comments...
                </div>
              )}
              {error && !loading && (
                <div className="rounded-xl border border-rose-400/20 bg-rose-500/10 p-2.5 text-rose-200">{error}</div>
              )}
              {!loading && meta && (
                <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
                  {meta.comments.map((c) => {
                    const isLong = c.text.length > 220;
                    const isExp = Boolean(expanded[c.id]);
                    return (
                      <div key={c.id || c.author + c.timeText} className="rounded-xl bg-white/[0.03] p-2.5 transition hover:bg-white/[0.05]">
                        <div className="flex items-center gap-2">
                          <div className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-violet-500/25 text-[10px] font-semibold text-violet-100">
                            {c.author.replace(/^@/, "").charAt(0).toUpperCase()}
                          </div>
                          <span className={`truncate font-medium ${c.isUploader ? "text-violet-300" : "text-white/90"}`}>
                            {c.author}
                          </span>
                          {c.isPinned && <span className="rounded bg-white/10 px-1.5 py-0.5 text-[9px] text-white/65">Pinned</span>}
                          <span className="ml-auto shrink-0 text-[10px] text-white/40">{c.timeText}</span>
                        </div>
                        <p className="mt-1.5 whitespace-pre-wrap pl-8 leading-relaxed text-white/80">
                          {isLong && !isExp ? `${c.text.slice(0, 220)}…` : c.text}
                        </p>
                        <div className="mt-1.5 flex items-center gap-3 pl-8 text-[10px] text-white/45">
                          <span className="inline-flex items-center gap-1">
                            <ThumbsUp className="h-3 w-3" /> {fmtCount(c.likeCount)}
                          </span>
                          {isLong && (
                            <button type="button" onClick={() => setExpanded((prev) => ({ ...prev, [c.id]: !prev[c.id] }))} className="text-violet-300 hover:underline">
                              {isExp ? "Less" : "Read more"}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {meta.comments.length === 0 && <p className="py-4 text-center text-white/45">No comments available.</p>}
                </div>
              )}
            </div>
          )}

          {openTab === "transcript" && (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/35" />
                  <input
                    value={txSearch}
                    onChange={(e) => setTxSearch(e.target.value)}
                    placeholder="Search transcript & click to jump..."
                    className="w-full rounded-full border border-white/10 bg-white/[0.04] py-1.5 pl-8 pr-3 text-[11px] text-white placeholder:text-white/35 focus:border-violet-400/50 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  disabled={!transcript?.segments?.length}
                  onClick={async () => {
                    const txt = (transcript?.segments ?? []).map((s) => `[${fmtTime(s.start)}] ${s.text}`).join("\n");
                    await navigator.clipboard?.writeText(txt).catch(() => {});
                    setTxCopied(true);
                    setTimeout(() => setTxCopied(false), 1800);
                  }}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/[0.08] px-3 py-1.5 text-[11px] font-medium text-white/85 transition hover:bg-white/15 disabled:opacity-35"
                >
                  <Copy className="h-3 w-3" /> {txCopied ? "Copied" : "Copy"}
                </button>
              </div>

              {cleanLangs.length > 0 && (
                <div className="hina-no-scrollbar flex items-center gap-1.5 overflow-x-auto">
                  {cleanLangs.slice(0, 6).map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => void loadTranscript(code)}
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-medium transition ${
                        transcript?.lang === code ? "bg-violet-500/40 text-white" : "bg-white/[0.05] text-white/55 hover:text-white"
                      }`}
                    >
                      {cleanLangLabel(code)}
                    </button>
                  ))}
                  {transcript?.isAuto && <span className="shrink-0 text-[10px] text-white/35">· Auto</span>}
                </div>
              )}

              {txLoading && (
                <div className="flex items-center justify-center gap-2 py-6 text-white/55">
                  <Loader2 className="h-4 w-4 animate-spin" /> Loading captions...
                </div>
              )}
              {txError && !txLoading && (
                <div className="rounded-xl border border-rose-400/20 bg-rose-500/10 p-2.5 text-rose-200">{txError}</div>
              )}
              {!txLoading && transcript && (
                <div className="max-h-72 space-y-0.5 overflow-y-auto pr-1">
                  {transcript.segments
                    .filter((s) => (txSearch.trim() ? s.text.toLowerCase().includes(txSearch.trim().toLowerCase()) : true))
                    .map((s, idx) => (
                      <button
                        key={`${s.start}-${idx}`}
                        type="button"
                        onClick={() => onSeek?.(s.start)}
                        className="group flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left transition hover:bg-white/[0.06]"
                      >
                        <span className="mt-0.5 shrink-0 rounded-md bg-violet-500/20 px-1.5 py-0.5 font-mono text-[10px] text-violet-200 transition group-hover:bg-violet-500/40">
                          {fmtTime(s.start)}
                        </span>
                        <span className="leading-relaxed text-white/80 group-hover:text-white">{s.text}</span>
                      </button>
                    ))}
                  {transcript.segments.length === 0 && (
                    <p className="py-4 text-center text-white/45">No captions available for this video.</p>
                  )}
                </div>
              )}
            </div>
          )}

          {openTab === "info" && (
            <div className="space-y-2.5">
              {loading && (
                <div className="flex items-center justify-center gap-2 py-4 text-white/55">
                  <Loader2 className="h-4 w-4 animate-spin" /> Loading details...
                </div>
              )}
              {meta && (
                <>
                  {meta.title && <p className="text-[13px] font-semibold text-white/95">{meta.title}</p>}
                  <div className="flex flex-wrap gap-1.5 text-[11px] text-white/65">
                    {meta.viewCount > 0 && <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5">{fmtCount(meta.viewCount)} views</span>}
                    {meta.likeCount > 0 && <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5">{fmtCount(meta.likeCount)} likes</span>}
                    {meta.uploadDate && <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5">{meta.uploadDate}</span>}
                  </div>
                  <div className="max-h-60 overflow-y-auto whitespace-pre-wrap rounded-xl bg-white/[0.03] p-3 leading-relaxed text-white/75">
                    {meta.description.split(/(\b\d{1,2}:\d{2}(?::\d{2})?\b)/g).map((part, idx) =>
                      /^\d{1,2}:\d{2}(?::\d{2})?$/.test(part) ? (
                        <button key={idx} type="button" onClick={() => onSeek?.(parseTimestamp(part))} className="font-mono text-violet-300 hover:underline">
                          {part}
                        </button>
                      ) : (
                        <span key={idx}>{part}</span>
                      )
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {openTab === "notes" && (
            <div className="space-y-2">
              {notes.length === 0 ? (
                <p className="py-4 text-center text-white/45">No local notes yet — save one from the Comments tab to bookmark a moment.</p>
              ) : (
                notes.map((n) => (
                  <div key={n.id} className="flex items-start justify-between gap-2 rounded-xl bg-white/[0.03] p-2.5">
                    <div className="space-y-1">
                      <button
                        type="button"
                        onClick={() => onSeek?.(n.atSeconds)}
                        className="rounded-md bg-violet-500/20 px-1.5 py-0.5 font-mono text-[10px] text-violet-200 hover:bg-violet-500/35"
                      >
                        {fmtTime(n.atSeconds)}
                      </button>
                      <p className="whitespace-pre-wrap text-white/85">{n.text}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const next = notes.filter((item) => item.id !== n.id);
                        setNotes(next);
                        persist({ notes: next });
                      }}
                      className="text-white/35 transition hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
