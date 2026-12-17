"use client";

import { Download, ExternalLink, Link2, Video } from "lucide-react";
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
  conversationId?: string;
};

export function SkillArtifacts({ artifacts, busy = false, onChessMove, onChessSettingsChange, onChessNewGame, conversationId }: SkillArtifactsProps) {
  if (!artifacts.length) return null;
  const hasOtherArtifacts = artifacts.some((artifact) => artifact.kind !== "chess_board" && artifact.kind !== "chess_move");
  return (
    <section className={hasOtherArtifacts ? "mt-3 border-t border-zinc-200 pt-3 dark:border-zinc-800" : "mt-3"} aria-label="Work results">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {artifacts.map((artifact, index) => {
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
            <a key={key} href={artifactUrl} target="_blank" rel="noopener noreferrer" download={isDownload ? artifact.filename || undefined : undefined} className="flex min-w-0 items-center gap-3 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-3 transition hover:border-indigo-300 hover:bg-indigo-50 dark:border-zinc-800 dark:bg-zinc-950 dark:hover:border-indigo-500/50 dark:hover:bg-indigo-500/10">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-indigo-500 dark:bg-zinc-900"><Icon className="h-4 w-4" /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-zinc-800 dark:text-zinc-100">{artifact.label || artifact.filename || (isDownload ? "Download file" : "Open link")}</span>
                {artifact.description && <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">{artifact.description}</span>}
                {artifact.filename && artifact.label && <span className="block truncate text-[11px] text-zinc-400">{artifact.filename}</span>}
              </span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
            </a>
          );
        })}
      </div>
    </section>
  );
}
