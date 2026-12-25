"use client";

import { YouTubeFeedCard } from "./YouTubeFeedCard";

import { useState, useEffect } from "react";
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
  interactiveActive?: boolean;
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

function TrackListCard({ tracks: init, busy }: { tracks: SkillGuiArtifact[]; onSendPrompt?: (p: string) => void; busy?: boolean }) {
  const [tracks, setTracks] = useState(init);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState(true);
  const [gone, setGone] = useState(false);
  const [q, setQ] = useState("");
  const [busyS, setBusyS] = useState(false);
  const [playingUrl, setPlayingUrl] = useState("");
  const [activePlayer, setActivePlayer] = useState<SkillGuiArtifact | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (activePlayer) {
      window.dispatchEvent(new CustomEvent("hina:active-media", { detail: activePlayer }));
    }
  }, [activePlayer]);
  if (gone) return null;

  const callSkill = async (skillId: string, functionName: string, args: Record<string, unknown>, ms = 12000) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    const items: Record<string, unknown>[] = [];
    const walk = (v: unknown) => {
      if (typeof v === "string") {
        const t = v.trim();
        if (t.startsWith("{") || t.startsWith("[")) { try { walk(JSON.parse(t)); } catch {} }
        return;
      }
      if (!v || typeof v !== "object") return;
      if (Array.isArray(v)) { v.forEach(walk); return; }
      const r = v as Record<string, unknown>;
      items.push(r);
      Object.values(r).forEach(walk);
    };
    try {
      const res = await fetch("/api/skills/preview", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: ctrl.signal,
        body: JSON.stringify({ skillId, functionName, arguments: args }),
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const txt = await res.text();
      txt.split("\n").forEach((ln) => {
        const p = ln.trim().replace(/^data:\s*/, "");
        if (p.startsWith("{") || p.startsWith("[")) try { walk(JSON.parse(p)); } catch {}
      });
      return items;
    } finally { clearTimeout(timer); }
  };

  const playInHina = async (url: string, label?: string) => {
    if (!url) return;
    setErr(""); setPlayingUrl(url);
    try {
      const objs = await callSkill("player", "play_video", { url }, 15000);
      const playerArt = objs.find((o) => o.kind === "player" && typeof o.url === "string") as SkillGuiArtifact | undefined;
      if (playerArt) {
        setActivePlayer({ ...playerArt, label: playerArt.label || label });
      } else {
        setErr("Could not open local player for this track.");
      }
    } catch { setErr("Player failed to start."); }
    finally { setPlayingUrl(""); }
  };

  const search = async () => {
    const query = q.trim();
    if (!query || busyS) return;
    setBusyS(true); setErr("");
    try {
      const objs = await callSkill("music-videos", "quick_search", { query, limit: 10 }, 12000);
      const seen = new Set<string>();
      const out: SkillGuiArtifact[] = [];
      for (const r of objs) {
        const url = String(r.url || r.sourceUrl || "");
        const label = String(r.label || r.title || "").trim();
        if (url && label && /^https?:\/\//i.test(url) && !seen.has(url) && (r.kind === "link" || r.description !== undefined)) {
          seen.add(url);
          out.push({ kind: "link", label, description: String(r.description || ""), url });
        }
      }
      if (!out.length) setErr("No tracks found."); else { setTracks(out); setAll(false); setOpen(true); setQ(""); }
    } catch { setErr("Search failed — try again."); }
    finally { setBusyS(false); }
  };

  const stop = () => {
    setActivePlayer(null);
    document.querySelectorAll("audio,video").forEach((el) => { try { (el as HTMLMediaElement).pause(); } catch {} });
  };

  const rows = all ? tracks : tracks.slice(0, 6);
  return (
    <div className="hina-glass-surface w-full overflow-hidden rounded-2xl border border-white/12 shadow-xl">
      <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-white/[0.025] px-4 py-2.5">
        <button type="button" onClick={() => setOpen(!open)} className="flex items-center gap-2 text-left">
          <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-indigo-500/25 text-xs">♪</span>
          <span className="text-sm font-semibold whitespace-nowrap">Tracks</span>
          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] tabular-nums">{tracks.length}</span>
          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300 whitespace-nowrap">0 tokens</span>
          <span className="text-xs opacity-50">{open ? "▴" : "▾"}</span>
        </button>
        <div className="flex items-center gap-1.5 shrink-0">
          <button type="button" onClick={() => { window.dispatchEvent(new CustomEvent("hina:active-media-clear")); stop(); }} className="hina-chip rounded-full px-3 py-1 text-[11px] whitespace-nowrap">Stop</button>
          <button type="button" onClick={() => { window.dispatchEvent(new CustomEvent("hina:active-media-clear")); setGone(true); }} className="hina-chip h-7 w-7 rounded-full text-sm">×</button>
        </div>
      </div>

      {activePlayer && (
        <div className="border-b border-white/10 bg-black/25 p-2">
          <SkillArtifacts artifacts={[activePlayer]} />
        </div>
      )}

      {open && (
        <div className="p-2 space-y-0.5">
          {rows.map((t, i) => {
            const url = t.url || t.sourceUrl || "";
            const isLoading = playingUrl === url;
            return (
              <div key={`${url}-${i}`} className="group flex items-center justify-between gap-3 rounded-xl px-3 py-2 hover:bg-white/[0.08]">
                <button type="button" onClick={() => playInHina(url, t.label)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] text-[11px] opacity-70 group-hover:bg-indigo-500/30">{i + 1}</span>
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-medium">{t.label || "Untitled"}</div>
                    {t.description && <div className="truncate text-[11px] opacity-55">{t.description}</div>}
                  </div>
                </button>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button type="button" onClick={() => playInHina(url, t.label)} disabled={isLoading}
                    className="rounded-full bg-indigo-500/75 px-3 py-1 text-[11px] font-medium text-white hover:bg-indigo-500 disabled:opacity-50 whitespace-nowrap">
                    {isLoading ? "Loading…" : "Play"}
                  </button>
                  <a href={url || "#"} target="_blank" rel="noreferrer" title="Open externally" className="hina-chip rounded-full px-2 py-1 text-[10px] opacity-60 hover:opacity-100">↗</a>
                </div>
              </div>
            );
          })}
          <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-white/10 px-1 pt-2">
            {tracks.length > 6 && (
              <button type="button" onClick={() => setAll(!all)} className="hina-chip rounded-xl px-3 py-1.5 text-[11px] whitespace-nowrap">
                {all ? "Show less" : `Show all ${tracks.length}`}
              </button>
            )}
            <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); search(); } }}
              placeholder="Search artist, mood, or song (0 tokens)…" disabled={busyS || busy}
              className="hina-glass-subtle min-w-[160px] flex-1 rounded-xl px-3 py-1.5 text-xs outline-none" />
            <button type="button" onClick={search} disabled={busyS || !q.trim()}
              className="rounded-xl bg-indigo-500/80 px-4 py-1.5 text-xs font-medium text-white disabled:opacity-40">
              {busyS ? "Searching…" : "Search"}
            </button>
          </div>
          {err && <div className="px-2 pt-1 text-[11px] text-rose-400">{err}</div>}
        </div>
      )}
    </div>
  );
}


export function SkillArtifacts({
  artifacts,
  busy = false,
  interactiveActive = true,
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
      && a.kind !== "permission_request" && a.kind !== "file_tree" && a.kind !== "image" && a.kind !== "yt_feed"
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
          if (artifact.kind === "yt_feed") {
            return (
              <div key={`${artifact.kind}-${index}`} className="col-span-full w-full">
                <YouTubeFeedCard initialFeed={(artifact.feed as "recommended" | "subs" | "history" | "watchlater" | "liked") || "recommended"} />
              </div>
            );
          }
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
          if (artifact.kind === "jsx") return <SkillInteractiveJsx key={key} artifact={artifact} active={interactiveActive} />;
          if (artifact.kind === "terminal") return <TerminalCard key={key} artifact={artifact} conversationId={conversationId} />;
          if (artifact.kind === "diff") return <DiffCard key={key} artifact={artifact} conversationId={conversationId} />;
          if (artifact.kind === "permission_request") return <PermissionCard key={key} artifact={artifact} active={interactiveActive} />;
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
            if (/\.(?:mp4|webm|ogg)(?:[?#]|$)/i.test(artifactUrl) || artifactUrl.startsWith("/api/player/downloads/stream")) {
              return (
                <div key={key} className="col-span-full max-w-2xl overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-950 dark:border-zinc-800">
                  <video src={artifactUrl} controls preload="metadata" aria-label={artifact.label || "Saved media"} className="aspect-video w-full bg-black" />
                  {(artifact.label || artifact.description) && (
                    <div className="px-3.5 py-2">
                      {artifact.label && <p className="truncate text-xs font-semibold text-zinc-100">{artifact.label}</p>}
                      {artifact.description && <p className="truncate text-[11px] text-zinc-400">{artifact.description}</p>}
                    </div>
                  )}
                </div>
              );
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

      </div>
      {groupAsTrackCard && (
        <div className="mt-2 w-full">
          <TrackListCard tracks={linkArtifacts} onSendPrompt={onSendPrompt} busy={busy} />
        </div>
      )}
    </section>
  );
}
