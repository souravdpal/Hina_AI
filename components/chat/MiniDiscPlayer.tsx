"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUpRight,
  Headphones,
  Music2,
  Pause,
  Play,
  Repeat,
  Shuffle,
  SkipBack,
  SkipForward,
  Video,
  X,
} from "lucide-react";

type MiniDiscPlayerProps = {
  title: string;
  thumbnailUrl?: string;
  playing: boolean;
  currentTime: number;
  duration: number;
  mode: "music" | "video";
  onToggleMode: () => void;
  onTogglePlay: () => void;
  onSeek?: (time: number) => void;
  onPrev?: () => void;
  onNext?: () => void;
  shuffle?: boolean;
  onToggleShuffle?: () => void;
  loop?: boolean;
  onToggleLoop?: () => void;
  onExpand?: () => void;
  expandLabel?: string;
  onClose?: () => void;
};

function formatClock(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const value = Math.floor(seconds);
  const minutes = Math.floor(value / 60);
  const remainder = String(value % 60).padStart(2, "0");
  return `${minutes}:${remainder}`;
}

export function MiniDiscPlayer({
  title,
  thumbnailUrl,
  playing,
  currentTime,
  duration,
  mode,
  onToggleMode,
  onTogglePlay,
  onSeek,
  onPrev,
  onNext,
  shuffle,
  onToggleShuffle,
  loop,
  onToggleLoop,
  onExpand,
  expandLabel = "Open",
  onClose,
}: MiniDiscPlayerProps) {
  const [expanded, setExpanded] = useState(false);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed bottom-24 right-4 z-[9980] flex flex-col items-end gap-2">
      {expanded && (
        <div
          role="dialog"
          aria-label={`Mini player controls: ${title}`}
          className="w-72 overflow-hidden rounded-2xl border border-white/15 bg-zinc-950/95 p-3 text-zinc-100 shadow-[0_20px_50px_-12px_rgba(0,0,0,0.85)] backdrop-blur-xl"
        >
          <div className="flex items-center gap-2.5">
            <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-full ring-2 ring-violet-400/40">
              {thumbnailUrl ? (
                <img
                  src={thumbnailUrl}
                  alt={title}
                  className={`h-full w-full object-cover ${playing ? "animate-spin" : ""}`}
                  style={{ animationDuration: "8s" }}
                />
              ) : (
                <div
                  className={`grid h-full w-full place-items-center bg-gradient-to-br from-violet-600/70 to-zinc-900 ${playing ? "animate-spin" : ""}`}
                  style={{ animationDuration: "8s" }}
                >
                  <Music2 className="h-4 w-4 text-white/90" />
                </div>
              )}
              <span className="absolute inset-0 m-auto h-2.5 w-2.5 rounded-full border border-white/30 bg-zinc-950" />
            </div>

            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-white" title={title}>
                {title}
              </p>
              <button
                type="button"
                onClick={onToggleMode}
                title="Switch between Music and Video mode"
                className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-medium text-violet-300 transition hover:text-violet-200"
              >
                {mode === "music" ? <Headphones className="h-3 w-3" /> : <Video className="h-3 w-3" />}
                {mode === "music" ? "Music mode" : "Video mode"}
              </button>
            </div>

            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Stop and close mini player"
                className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {onSeek && duration > 0 && (
            <div className="mt-2.5 flex items-center gap-2 text-[10px] tabular-nums text-zinc-400">
              <span className="w-8 text-right">{formatClock(currentTime)}</span>
              <input
                type="range"
                aria-label="Seek track"
                min={0}
                max={duration}
                step="0.5"
                value={Math.min(currentTime, duration)}
                onChange={(e) => onSeek(Number(e.target.value))}
                className="h-1 flex-1 cursor-pointer accent-violet-500"
              />
              <span className="w-8">{formatClock(duration)}</span>
            </div>
          )}

          <div className="mt-2.5 flex items-center justify-between">
            <div className="flex items-center gap-1">
              {onToggleShuffle && (
                <button
                  type="button"
                  onClick={onToggleShuffle}
                  aria-label="Toggle shuffle"
                  className={`grid h-7 w-7 place-items-center rounded-lg transition ${shuffle ? "bg-violet-500/25 text-violet-200" : "text-zinc-400 hover:bg-white/10 hover:text-white"}`}
                >
                  <Shuffle className="h-3.5 w-3.5" />
                </button>
              )}
              {onPrev && (
                <button
                  type="button"
                  onClick={onPrev}
                  aria-label="Previous track"
                  className="grid h-7 w-7 place-items-center rounded-lg text-zinc-300 hover:bg-white/10 hover:text-white"
                >
                  <SkipBack className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={onTogglePlay}
                aria-label={playing ? "Pause" : "Play"}
                className="grid h-8 w-8 place-items-center rounded-full bg-violet-500 text-white shadow-md hover:bg-violet-400"
              >
                {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 translate-x-[0.5px]" />}
              </button>
              {onNext && (
                <button
                  type="button"
                  onClick={onNext}
                  aria-label="Next track"
                  className="grid h-7 w-7 place-items-center rounded-lg text-zinc-300 hover:bg-white/10 hover:text-white"
                >
                  <SkipForward className="h-3.5 w-3.5" />
                </button>
              )}
              {onToggleLoop && (
                <button
                  type="button"
                  onClick={onToggleLoop}
                  aria-label="Toggle repeat"
                  className={`grid h-7 w-7 place-items-center rounded-lg transition ${loop ? "bg-violet-500/25 text-violet-200" : "text-zinc-400 hover:bg-white/10 hover:text-white"}`}
                >
                  <Repeat className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {onExpand && (
              <button
                type="button"
                onClick={() => {
                  setExpanded(false);
                  onExpand();
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[10px] font-medium text-zinc-200 transition hover:bg-white/10"
              >
                {expandLabel}
                <ArrowUpRight className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Compact floating vinyl disc button */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-label={`${expanded ? "Hide" : "Show"} controls for ${title}`}
        title={title}
        className={`group relative h-11 w-11 overflow-hidden rounded-full border bg-zinc-950 shadow-[0_10px_28px_rgba(0,0,0,0.65)] transition hover:scale-105 ${
          playing
            ? "border-violet-400/70 ring-2 ring-violet-500/30"
            : "border-white/20 opacity-85 hover:opacity-100"
        }`}
      >
        {thumbnailUrl ? (
          <img
            src={thumbnailUrl}
            alt={title}
            className={`h-full w-full object-cover ${playing ? "animate-spin" : ""}`}
            style={{ animationDuration: "8s" }}
          />
        ) : (
          <div
            className={`grid h-full w-full place-items-center bg-gradient-to-br from-violet-600/80 via-zinc-900 to-zinc-950 ${playing ? "animate-spin" : ""}`}
            style={{ animationDuration: "8s" }}
          >
            <Music2 className="h-4 w-4 text-white/90" />
          </div>
        )}
        <span className="pointer-events-none absolute inset-0 m-auto h-3 w-3 rounded-full border border-white/40 bg-zinc-950 shadow-inner" />
      </button>
    </div>,
    document.body,
  );
}
