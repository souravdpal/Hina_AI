"use client";

import React, { useState } from "react";
import { AudioLines, Check, Copy, Download, ExternalLink, File as FileIcon, Loader2, Pencil, Play, RotateCcw, Search, Sparkles, User } from "lucide-react";
import { RichMessageContent } from "./RichMessageContent";
import { CHAT_MODES, Message, SkillGuiArtifact } from "./types";
import type { ChatSettings } from "@/interface";
import { speakText } from "./speech";
import { extractYouTubeId, isImageUrl, LinkArtifacts } from "./LinkArtifacts";
import { SkillArtifacts } from "./SkillArtifacts";
import { VisionGallery } from "./VisionGallery";
import { parseGalleryDirective } from "@/lib/ai/vision/presentation";
import { ActivityCard } from "./ActivityCard";
import { groundImageQuery, imageResultMatches } from "@/lib/ai/image-relevance";

interface MessageBubbleProps {
  message: Message;
  conversationId?: string;
  isStreaming?: boolean;
  onRegenerate?: () => void;
  onContinue?: () => void;
  onEdit?: (messageId: string, nextContent: string) => void;
  settings: ChatSettings;
  assistantName?: string;
  assistantImageUrl?: string;
  userPrompt?: string;
  externalOpenRequest?: { searchId?: string; resultId?: string; index?: number; nonce: number } | null;
  onVisionFollowup?: (prompt: string) => void;
  onChessMove?: (artifact: SkillGuiArtifact, fen: string, move: string, mood: string, level: number) => void;
  onChessSettingsChange?: (artifact: SkillGuiArtifact, mood: string, level: number) => void;
  onChessNewGame?: () => void;
  chessBusy?: boolean;
}

const GENERIC_IMAGE_TITLE_WORDS = new Set(["best", "photo", "photos", "image", "images", "portrait", "pictures", "pics", "red", "carpet", "look", "looks", "style", "wears", "wearing", "at", "the", "and", "for", "from", "with", "her", "his", "of", "in", "on", "a", "an", "2023", "2024", "2025", "2026"]);

function imageTitleWords(title: string) {
  return new Set((title.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((word) => word.length > 2 && !GENERIC_IMAGE_TITLE_WORDS.has(word)));
}

function imageTitlesLikelySame(first: string, second: string) {
  const a = imageTitleWords(first);
  const b = imageTitleWords(second);
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  return shared >= 3 && shared >= Math.min(a.size, b.size);
}

function normalizeImageUrl(raw: string) {
  try {
    const url = new URL(raw);
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_.+|w|h|width|height|resize|quality|q|auto)$/i.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    return url.href;
  } catch {
    return raw;
  }
}

export function MessageBubble({
  message,
  conversationId,
  isStreaming = false,
  onRegenerate,
  onContinue,
  onEdit,
  settings,
  assistantName,
  assistantImageUrl,
  userPrompt,
  externalOpenRequest,
  onVisionFollowup,
  onChessMove,
  onChessSettingsChange,
  onChessNewGame,
  chessBusy = false,
}: MessageBubbleProps) {
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [speechError, setSpeechError] = useState("");
  const [speechNote, setSpeechNote] = useState("");
  const [isEditing, setIsEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(message.content);
  const isUser = message.role === "user";
  const modeInfo = CHAT_MODES.find((m) => m.id === message.mode);
  const inlineImageTitles = [...message.content.matchAll(/!\[([^\]]*)\]\(https?:\/\/[^\s)]+\)/g)]
    .map(([, title]) => title);
  const inlineImageUrls = new Set([...message.content.matchAll(/https?:\/\/(?:[^()\s]|\([^()\s]*\))+/g)].map(([url]) => url.replace(/[.,;!?)]+$/, "")).filter(isImageUrl).map(normalizeImageUrl));
  const shownImageTitles = inlineImageTitles.filter(Boolean);
  const seenImageUrls = new Set(inlineImageUrls);
  const parsedGallery = message.content ? parseGalleryDirective(message.content) : { cleanContent: "", presentation: null };
  const visibleSearches = (message.searches ?? []).map((search) => {
    if (search.kind !== "images") return { ...search, sourceQuery: search.query };
    const imageQuery = search.searchId ? search.query : (userPrompt ? groundImageQuery(userPrompt, search.query) : search.query);
    return {
      ...search,
      sourceQuery: search.query,
      query: imageQuery,
      results: search.results
        .filter((result) => (search.searchId ? true : imageResultMatches(imageQuery, result)))
        .filter((result) => {
          const imageUrl = result.imageUrl || result.thumbnailUrl || result.url;
          const thumbnailUrl = result.thumbnailUrl || imageUrl;
          if (seenImageUrls.has(normalizeImageUrl(imageUrl)) || seenImageUrls.has(normalizeImageUrl(thumbnailUrl)) || shownImageTitles.some((title) => imageTitlesLikelySame(title, result.title))) return false;
          seenImageUrls.add(normalizeImageUrl(imageUrl));
          seenImageUrls.add(normalizeImageUrl(thumbnailUrl));
          shownImageTitles.push(result.title);
          return true;
        }),
    };
  }).filter((search) => search.kind !== "images" || search.results.length > 0);

  const hasActivity = Boolean(
    message.activityFeed?.length ||
    message.activity?.length ||
    message.progressMessages?.length
  );
  const isActivelyWorking = isStreaming || Boolean(message.activityStatus);
  const hasMessageCardContent = Boolean(message.content.trim() || message.skillArtifacts?.length);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard may not be available
    }
  };

  const handleSpeak = async () => {
    setSpeechError("");
    setSpeaking(true);
    try {
      const source = await speakText(message.content, settings);
      setSpeechNote(source === "cached" ? "Replayed saved voice" : source === "generated" ? "Saved for next time" : "");
      if (source !== "device") setTimeout(() => setSpeechNote(""), 2600);
    }
    catch (error) { setSpeechError(error instanceof Error ? error.message : "Speech failed."); }
    finally { setSpeaking(false); }
  };

  if (isUser) {
    const attachments = message.skillArtifacts?.filter((artifact) => artifact.kind === "file") ?? [];
    const submitEdit = () => {
      const next = editDraft.trim();
      if (!next || !onEdit) return;
      setIsEditing(false);
      onEdit(message.id, next);
    };
    return (
      <div className="group flex justify-end gap-3">
        <div className="max-w-[85%] sm:max-w-[75%] flex flex-col items-end">
          {isEditing ? (
            <div className="w-full min-w-[260px] sm:min-w-[420px] rounded-2xl border border-indigo-400/50 bg-slate-900/95 p-3 shadow-lg">
              <textarea
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    submitEdit();
                  } else if (e.key === "Escape") {
                    setIsEditing(false);
                    setEditDraft(message.content);
                  }
                }}
                rows={Math.min(8, Math.max(2, editDraft.split("\n").length + 1))}
                autoFocus
                className="w-full resize-y rounded-xl border border-white/10 bg-slate-950/70 px-3 py-2 text-sm text-white placeholder:text-zinc-400 focus:border-indigo-400 focus:outline-none"
              />
              <div className="mt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsEditing(false);
                    setEditDraft(message.content);
                  }}
                  className="rounded-lg px-2.5 py-1 text-xs font-medium text-zinc-300 hover:bg-white/10 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={submitEdit}
                  disabled={!editDraft.trim()}
                  className="rounded-lg bg-indigo-500 px-3 py-1 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-50 transition-colors"
                >
                  Save &amp; Send
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-3xl rounded-tr-md bg-zinc-100 px-5 py-3 text-[15px] leading-relaxed text-zinc-900 dark:bg-[#282a2c] dark:text-[#e3e3e3]">
              {message.content && <p className="whitespace-pre-wrap break-words">{message.content}</p>}
              {attachments.length > 0 && <div className={`grid gap-2 ${message.content ? "mt-3" : ""}`}>
                {attachments.map((file, index) => <a key={`${file.url}-${index}`} href={file.url} download={file.filename || true} className="flex min-w-52 max-w-full items-center gap-2.5 rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-left transition hover:bg-white/15">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/10"><FileIcon className="h-4 w-4" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{file.filename || file.label || "Attached file"}</span>
                    <span className="block truncate text-[11px] text-white/65">{formatFileSize(file.size)}{file.mimeType ? ` · ${file.mimeType}` : ""}</span>
                  </span>
                  <Download className="h-4 w-4 shrink-0 text-white/70" />
                </a>)}
              </div>}
              <LinkArtifacts content={message.content} youtubeOnly />
            </div>
          )}
          <div className="mt-1 flex items-center gap-2 px-1">
            {onEdit && !isEditing && (
              <button
                type="button"
                onClick={() => {
                  setEditDraft(message.content);
                  setIsEditing(true);
                }}
                title="Edit message and re-send"
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-zinc-400 opacity-100 hover:bg-zinc-200/70 hover:text-zinc-700 dark:hover:bg-white/10 dark:hover:text-zinc-200 sm:opacity-0 sm:group-hover:opacity-100 transition"
              >
                <Pencil className="h-3 w-3" />
                <span>Edit</span>
              </button>
            )}
            <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
              {message.timestamp}
            </span>
          </div>
        </div>
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-200 dark:bg-slate-800 text-zinc-700 dark:text-zinc-200">
          <User className="h-4 w-4" />
        </div>
      </div>
    );
  }

  return (
    <div id={`chat-message-${message.id}`} className="group flex items-start gap-3 sm:gap-4">
      <div
        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${
          modeInfo?.accentColor ?? "from-indigo-500 to-violet-600"
        } text-white shadow-xs`}
        style={assistantImageUrl ? { backgroundImage: `url("${assistantImageUrl.replaceAll('"', '%22')}")`, backgroundPosition: "center", backgroundSize: "cover" } : undefined}
      >
        {!assistantImageUrl && <Sparkles className="h-4 w-4" />}
      </div>

      <div className="min-w-0 flex-1">
        {/* Assistant header meta */}
        <div className="mb-1.5 flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
            {assistantName || "Hina AI"}
          </span>
          {modeInfo && (
            <span
              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${modeInfo.badgeClass}`}
            >
              {modeInfo.id === "live" && (
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              )}
              {modeInfo.label}
            </span>
          )}
          <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
            {message.timestamp}
          </span>
          {isStreaming && (
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 dark:bg-indigo-500/15 px-2 py-0.5 text-[10px] font-medium text-indigo-600 dark:text-indigo-300">
              <span className="h-1.5 w-1.5 rounded-full bg-indigo-500 animate-pulse" />
              Streaming
            </span>
          )}
        </div>

        {/* Live or completed activity card (never hidden while thinking/searching) */}
        {(isActivelyWorking || hasActivity) && (
          <div className={hasMessageCardContent || visibleSearches.length ? "mb-2" : ""}>
            <ActivityCard
              activityStatus={message.activityStatus}
              activityFeed={message.activityFeed}
              progressMessages={message.progressMessages}
              activity={message.activity}
              active={isActivelyWorking}
            />
          </div>
        )}

        {/* Rich message card — only rendered once text or skill artifacts exist */}
        {hasMessageCardContent && (
          <div className="pt-0.5 text-[15px] leading-7 text-zinc-800 dark:text-[#e3e3e3]">
            {message.skillArtifacts?.length ? (
              <SkillArtifacts
                artifacts={message.skillArtifacts}
                busy={chessBusy || isStreaming}
                conversationId={conversationId}
                onChessMove={onChessMove}
                onChessSettingsChange={onChessSettingsChange}
                onChessNewGame={onChessNewGame}
              />
            ) : null}
            {message.content.trim() && (
              <RichMessageContent content={parsedGallery.cleanContent} isStreaming={isStreaming} imageSubject={userPrompt} />
            )}
          </div>
        )}

        {!!visibleSearches.length && visibleSearches.map((search, searchIndex) => (
          search.kind === "images" ? (
            <div key={`images-${search.searchId ?? search.query}-${searchIndex}`} className="mt-3">
              <VisionGallery
                search={search}
                presentation={parsedGallery.presentation}
                conversationId={conversationId}
                initialVisibleCount={4}
                externalOpenRequest={externalOpenRequest}
                onMoreLikeThis={onVisionFollowup}
              />
            </div>
          ) : (
            <section key={`web-${search.query}-${searchIndex}`} className="mt-3 overflow-hidden rounded-2xl border border-zinc-200/80 bg-zinc-50/80 dark:border-zinc-800 dark:bg-zinc-900/70" aria-label="Web search results">
              <div className="flex items-center gap-2 px-3.5 pb-2.5 pt-3 text-xs font-medium text-zinc-700 dark:text-zinc-200 sm:px-4">
                <Search className="h-4 w-4 text-emerald-500" />
                <span className="min-w-0 truncate">{`Sources for ${search.query}`}</span>
                <span className="ml-auto hidden shrink-0 text-[10px] text-zinc-400 sm:inline">{search.provider}</span>
              </div>
              <ul className="space-y-2 px-3.5 pb-3 sm:px-4">
                {search.results.map((result, index) => (
                  <li key={`${result.url}-${index}`} className="text-xs">
                    {extractYouTubeId(result.url) && <iframe src={`https://www.youtube-nocookie.com/embed/${extractYouTubeId(result.url)}`} title={result.title} loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowFullScreen className="mb-2 aspect-video w-full max-w-lg rounded-lg border-0 bg-black"/>}
                    <a href={result.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-indigo-600 hover:underline dark:text-indigo-300">{result.title}<ExternalLink className="h-3 w-3 shrink-0" /></a>
                    {result.content && <p className="mt-0.5 line-clamp-2 text-zinc-500 dark:text-zinc-400">{result.content}</p>}
                    <p className="mt-0.5 truncate text-[10px] text-zinc-400">{result.url}</p>
                  </li>
                ))}
              </ul>
            </section>
          )
        ))}

        {/* Action bar */}
        {!isStreaming && !message.activityStatus && (
          <div className="mt-1.5 flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-colors"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
            <button type="button" onClick={handleSpeak} disabled={speaking} title="Read aloud" className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 disabled:opacity-50">
              {speaking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <AudioLines className="h-3.5 w-3.5" />}<span>{speaking ? "Speaking" : "Read aloud"}</span>
            </button>
            {onRegenerate && (
              <button
                type="button"
                onClick={onRegenerate}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-colors"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Regenerate</span>
              </button>
            )}
            {onContinue && (
              <button type="button" onClick={onContinue} className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-500">
                <Play className="h-3.5 w-3.5" /><span>Continue</span>
              </button>
            )}
          </div>
        )}
        {speechError && <p className="mt-1 text-xs text-rose-500">{speechError}</p>}
        {speechNote && <p className="mt-1 text-xs text-emerald-600 dark:text-emerald-400">{speechNote}</p>}
      </div>
    </div>
  );
}

function formatFileSize(size?: number) {
  if (size === undefined || !Number.isFinite(size) || size < 0) return "File";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}
