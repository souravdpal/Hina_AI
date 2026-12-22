"use client";

import { useState } from "react";
import { Download, ExternalLink, Link2, Music2, RefreshCw, Send, Square, Video } from "lucide-react";
import type { SkillGuiArtifact } from "./types";
import { extractYouTubeId } from "./LinkArtifacts";
import { ProtectedImage } from "./ProtectedImage";
import { ChessBoard } from "@/components/chess/ChessBoard";
import { LocalPlayer } from "./LocalPlayer";
import { SiteViewer } from "./SiteViewer";
import { HtmlArtifactPreview } from "./HtmlArtifactPreview";
import { SkillInteractiveJsx } from "./SkillInteractiveJsx";
import { TerminalCard } from "./TerminalCard";
import { DiffCard } from "./DiffCard";
import { PermissionCard } from "./PermissionCard";

type SkillArtifactsProps = {
  artifacts: SkillGuiArtifact[];
  busy?: boolean;
  onChessMove?: (artifact: SkillGuiArtifact, fen: string, move: string, mood: string, level: number) => void;
  onChessSettingsChange?: (artifact: SkillGuiArtifact, mood: string, level: number) => void;
  onChessNewGame?: () => void;
  onSendPrompt?: (prompt: string) => void;
  conversationId?: string;
};

function isMusicLink(artifact: SkillGuiArtifact) {
  const url = (artifact.url ?? "").toLowerCase();
  return (
    /youtube\.com|youtu\.be|music\.youtube\.com|spotify\.com|music\.apple\.com|soundcloud\.com/.test(url)
  );
}

function TrackListCard({
  tracks,
  onSendPrompt,
  busy,
}: {
  tracks: SkillGuiArtifact[];
  onSendPrompt?: (prompt: string) => void;
  busy?: boolean;
}) {
  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState("");
  const [stoppedNotice, setStoppedNotice] = useState(false);

  const visible = showAll ? tracks : tracks.slice(0, 6);
  const hasMore = tracks.length > 6;

  const handleStop = () => {
    // Pause any HTML5 media elements immediately
    document.querySelectorAll("audio, video").forEach((el) => {
      try {
        (el as HTMLMediaElement).pause();
      } catch {
        // ignore
      }
    });
    setStoppedNotice(true);
    window.setTimeout(() => setStoppedNotice(false), 2000);
    onSendPrompt?.("stop playback");
  };

  const handleRefresh = () => {
    const sampleArtists = Array.from(
      new Set(
        tracks
          .map((t) => t.description?.trim())
          .filter((v): v is string => Boolean(v)),
      ),
    ).slice(0, 3);
    const context = sampleArtists.length ? ` similar to ${sampleArtists.join(", ")}` : "";
    onSendPrompt?.(`Suggest a fresh batch of different songs${context}`);
  };

  const handleQuerySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    setQuery("");
    onSendPrompt?.(trimmed);
  };

  return (
    <section className="hina-glass-surface col-span-full overflow-hidden rounded-2xl">
      <div className="flex items-center justify-between gap-2 border-b border-black/[0.06] px-3.5 py-2.5 dark:border-white/[0.08]">
        <div className="flex items-center gap-2 text-xs font-semibold text-zinc-800 dark:text-zinc-100">
          <Music2 className="h-4 w-4 text-violet-400" />
          <span>Tracks</span>
          <span className="rounded-full bg-black/[0.06] px-2 py-0.5 text-[10px] font-medium tabular-nums text-zinc-600 dark:bg-white/[0.08] dark:text-zinc-300">
            {tracks.length}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={busy || !onSendPrompt}
            onClick={handleRefresh}
            className="hina-chip inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium disabled:opacity-45"
          >
            <RefreshCw className="h-3 w-3" />
            <span>New suggestions</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleStop}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/12 px-2.5 py-1 text-[11px] font-medium text-rose-600 transition hover:bg-rose-500/20 disabled:opacity-45 dark:text-rose-300"
          >
            <Square className="h-2.5 w-2.5 fill-current" />
            <span>{stoppedNotice ? "Stopped" : "Stop"}</span>
          </button>
        </div>
      </div>

      <ul className="divide-y divide-black/[0.04] dark:divide-white/[0.05]">
        {visible.map((track, idx) => (
          <li key={`${track.url ?? track.label}-${idx}`}>
            <a
              href={track.url ?? "#"}
              target="_blank"
              rel="noopener noreferrer"
              className="group flex items-center gap-3 px-3.5 py-2 transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.05]"
            >
              <span className="w-4 shrink-0 text-right text-[10.5px] tabular-nums text-zinc-400">
                {idx + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-medium text-zinc-800 dark:text-zinc-100">
                  {track.label || "Untitled track"}
                </span>
                {track.description && (
                  <span className="block truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                    {track.description}
                  </span>
                )}
              </span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0 opacity-40 transition-opacity group-hover:opacity-90" />
            </a>
          </li>
        ))}
      </ul>

      <div className="flex flex-wrap items-center gap-2 border-t border-black/[0.06] px-3 py-2 dark:border-white/[0.08]">
        {hasMore && (
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            className="hina-chip shrink-0 rounded-lg px-2.5 py-1.5 text-[11px] font-medium"
          >
            {showAll ? "Show less" : `Show all ${tracks.length}`}
          </button>
        )}
        <form onSubmit={handleQuerySubmit} className="flex min-w-[180px] flex-1 items-center gap-1.5">
          <input
            type="text"
            value={query}
            disabled={busy || !onSendPrompt}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ask for another artist, mood, or song…"
            className="h-8 w-full rounded-lg border border-black/10 bg-black/[0.03] px-2.5 text-xs text-zinc-800 placeholder:text-zinc-400 focus:border-violet-400/60 focus:outline-none dark:border-white/[0.09] dark:bg-white/[0.04] dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />
          <button
            type="submit"
            disabled={busy || !query.trim() || !onSendPrompt}
            aria-label="Send music query"
            className="hina-chip inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" />
          </button>
        </form>
      </div>
    </section>
  );
}

export function SkillArtifacts({
  artifacts,
  busy = false,
  onChessMove,
  onChessSettingsChange,
  onChessNewGame,
  onSendPrompt,
  conversationId,
}: SkillArtifactsProps) {
  if (!artifacts.length) return null;

  // Group large batches of link artifacts (especially music track lists) into a single clean card
  const linkArtifacts = artifacts.filter(
    (a) => a.kind !== "chess_move" && a.kind !== "player" && a.kind !== "site" && a.kind !== "chess_board"
      && a.kind !== "html" && a.kind !== "jsx" && a.kind !== "terminal" && a.kind !== "diff"
      && a.kind !== "permission_request" && a.kind !== "file_tree" && a.kind !== "image"
      && a.kind !== "video" && a.kind !== "download" && a.kind !== "file",
  );
  const groupAsTrackCard = linkArtifacts.length >= 4 && linkArtifacts.some(isMusicLink);
  const otherArtifacts = groupAsTrackCard
    ? artifacts.filter((a) => !linkArtifacts.includes(a))
    : artifacts;

  const hasOtherArtifacts = artifacts.some((artifact) => artifact.kind !== "chess_board" && artifact.kind !== "chess_move");
  return (
    <section className={hasOtherArtifacts ? "mt-3 border-t border-white/[0.08] pt-3" : "mt-3"} aria-label="Work results">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {otherArtifacts.map((artifact, index) => {
          const artifactUrl = artifact.url ?? "";
          const key = artifact.kind + "-" + (artifact.url ?? artifact.label ?? "html") + "-" + index;
          if (artifact.kind === "chess_move") return null;
          if (artifact.kind === "player") {
            if (!artifact.sessionId || !artifactUrl) return null;
            return <LocalPlayer key={key} artifact={artifact} />;
          }
          if (artifact.kind === "site") {
            if (!artifactUrl) return null;
            return <SiteViewer key={key} artifact={artifact} />;
          }
          if (artifact.kind === "chess_board") {
            if (artifact.active === false) return null;
            if (!onChessMove || !onChessSettingsChange) return null;
            const board = !busy && artifact.waitingForHina ? { ...artifact, waitingForHina: false } : artifact;
            return (
              <div key={key} className="col-span-full my-2 h-[min(76vh,620px)] min-h-[400px] w-full max-w-[680px]">
                <ChessBoard
                  artifact={board}
                  busy={busy}
                  onMove={onChessMove}
                  onSettingsChange={onChessSettingsChange}
                  onNewGame={onChessNewGame}
                />
              </div>
            );
          }
          if (artifact.kind === "html") {
            return <div key={key} className="col-span-full"><HtmlArtifactPreview artifact={artifact} /></div>;
          }
          if (artifact.kind === "jsx") return <SkillInteractiveJsx key={key} artifact={artifact} />;
          if (artifact.kind === "terminal") return <TerminalCard key={key} artifact={artifact} conversationId={conversationId} />;
          if (artifact.kind === "diff") return <DiffCard key={key} artifact={artifact} conversationId={conversationId} />;
          if (artifact.kind === "permission_request") return <PermissionCard key={key} artifact={artifact} />;
          if (artifact.kind === "file_tree") return <section key={key} className="col-span-full rounded-xl border border-zinc-200 bg-zinc-50 p-3 dark:border-white/[0.08] dark:bg-[#171719]"><h3 className="mb-2 text-xs font-semibold text-zinc-700 dark:text-zinc-200">{artifact.label || "Workspace files"}</h3><ul className="max-h-64 space-y-1 overflow-auto font-mono text-[11px] text-zinc-600 dark:text-zinc-300">{artifact.files?.map((file) => <li key={file} className="truncate">{file}</li>)}</ul></section>;
          if (artifact.kind === "image") {
            const isSingleImage = artifacts.filter((item) => item.kind === "image").length === 1;
            return (
              <figure key={key} className={`group overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 ${isSingleImage ? "col-span-full max-w-xl" : ""}`}>
                <div className={isSingleImage ? "relative flex max-h-[420px] items-center justify-center overflow-hidden bg-zinc-950/90" : "relative aspect-[4/3]"}>
                  <ProtectedImage
                    src={artifactUrl}
                    alt={artifact.label || artifact.description || "Image from skill"}
                    className={isSingleImage ? "max-h-[420px] w-auto max-w-full object-contain" : "h-full w-full object-cover"}
                    fallbackClassName="h-48 w-full"
                  />
                </div>
                <figcaption className="flex items-center justify-between gap-3 border-t border-zinc-200/70 px-3 py-2 text-xs text-zinc-600 dark:border-zinc-800 dark:text-zinc-300">
                  <span className="min-w-0 truncate">{artifact.label || artifact.description || "Image"}</span>
                  <a href={artifactUrl} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-indigo-600 hover:underline dark:text-indigo-300">
                    <span>Original</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </figcaption>
              </figure>
            );
          }

          if (artifact.kind === "video") {
            const youtubeId = extractYouTubeId(artifactUrl);
            if (youtubeId) {
              return (
                <div key={key} className="overflow-hidden rounded-xl border border-zinc-200 dark:border-zinc-800">
                  <iframe src={"https://www.youtube-nocookie.com/embed/" + youtubeId} title={artifact.label || "Skill video"} loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowFullScreen className="aspect-video w-full bg-black" />
                  {artifact.description && <p className="px-3 py-2 text-xs text-zinc-500 dark:text-zinc-400">{artifact.description}</p>}
                </div>
              );
            }
            if (/\.(?:mp4|webm|ogg)(?:[?#]|$)/i.test(artifactUrl)) {
              return <video key={key} src={artifactUrl} controls preload="metadata" aria-label={artifact.label || "Skill video"} className="aspect-video w-full rounded-xl border border-zinc-200 bg-black dark:border-zinc-800" />;
            }
          }

          const isDownload = artifact.kind === "download" || artifact.kind === "file";
          const Icon = isDownload ? Download : artifact.kind === "video" ? Video : Link2;
          return (
            <a key={key} href={artifactUrl} target="_blank" rel="noopener noreferrer" download={isDownload ? artifact.filename || undefined : undefined} className="hina-chip flex min-w-0 items-center gap-3 rounded-xl px-3 py-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-black/5 text-violet-400 dark:bg-white/[0.06]"><Icon className="h-4 w-4" /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium">{artifact.label || artifact.filename || (isDownload ? "Download file" : "Open link")}</span>
                {artifact.description && <span className="block truncate text-[11px] opacity-60">{artifact.description}</span>}
              </span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0 opacity-45" />
            </a>
          );
        })}

        {groupAsTrackCard && (
          <TrackListCard tracks={linkArtifacts} onSendPrompt={onSendPrompt} busy={busy} />
        )}
      </div>
    </section>
  );
}
