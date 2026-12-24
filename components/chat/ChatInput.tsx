"use client";

import React, { useEffect, useRef } from "react";
import { ArrowRightLeft, Command, File as FileIcon, Paperclip, SendHorizontal, Sparkles, Square, X } from "lucide-react";
import { CHAT_MODES, ChatMode } from "./types";
import type { UploadedChatFile } from "@/interface/chat";

export type ComposerCommand = { id: string; label: string; description: string; value: string; category: "command" | "skill" };

interface ChatInputProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  isBusy: boolean;
  isStreaming: boolean;
  activeMode: ChatMode;
  allowCrossModeContext: boolean;
  onCrossModeContextChange: (enabled: boolean) => void;
  commands: ComposerCommand[];
  suggestions: string[];
  onSuggestionSelect: (suggestion: string) => void;
  files: UploadedChatFile[];
  isUploadingFiles: boolean;
  fileError: string;
  onFilesSelected: (files: File[]) => void;
  onRemoveFile: (id: string) => void;
  placeholder?: string;
  compact?: boolean;
  disabled?: boolean;
}

export function ChatInput({
  value,
  onChange,
  onSend,
  onStop,
  isBusy,
  isStreaming,
  activeMode,
  allowCrossModeContext,
  onCrossModeContextChange,
  commands,
  suggestions,
  onSuggestionSelect,
  files,
  isUploadingFiles,
  fileError,
  onFilesSelected,
  onRemoveFile,
  placeholder,
  compact = false,
  disabled = false,
}: ChatInputProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const modeInfo = CHAT_MODES.find((m) => m.id === activeMode) ?? CHAT_MODES[0];
  const slashMatch = value.match(/(?:^|\s)\/([a-zA-Z0-9_-]*)$/);
  const slashQuery = slashMatch?.[1]?.toLowerCase();
  const filteredCommands = slashQuery === undefined ? [] : commands.filter((command) => `${command.id} ${command.label} ${command.description}`.toLowerCase().includes(slashQuery));

  // Auto-resize textarea height based on content
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [value]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!isBusy && !isUploadingFiles && (value.trim() || files.length > 0)) {
        onSend();
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isStreaming) {
      onStop();
      return;
    }
    if (!isBusy && !isUploadingFiles && (value.trim() || files.length > 0)) {
      onSend();
    }
  };

  return (
    <div className="shrink-0 hina-composer-fade px-3 pt-3 pb-[max(0.65rem,env(safe-area-inset-bottom))] sm:px-5">
      {suggestions.length > 0 && <div className="mx-auto mb-1.5 flex w-full max-w-3xl items-center gap-1.5 overflow-x-auto pb-0.5 hina-no-scrollbar" aria-label="Suggested follow-up prompts">
        <span className="shrink-0 text-[10px] font-medium uppercase tracking-wide text-zinc-400">Try next</span>
        {suggestions.map((suggestion) => <button key={suggestion} type="button" onClick={() => onSuggestionSelect(suggestion)} className="hina-chip shrink-0 rounded-full px-3.5 py-1.5 text-[11px] font-medium">{suggestion}</button>)}
      </div>}
      {activeMode === "rp" && (
        <div className="mx-auto mb-1.5 flex w-full max-w-3xl items-center gap-1.5 overflow-x-auto pb-0.5 hina-no-scrollbar" aria-label="Roleplay formatting tools">
          <button
            type="button"
            onClick={() => {
              const el = textareaRef.current;
              const start = el?.selectionStart ?? value.length;
              const end = el?.selectionEnd ?? value.length;
              const sel = value.slice(start, end);
              const next = `${value.slice(0, start)}**${sel}**${value.slice(end)}`;
              onChange(next);
              requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(start + 2, start + 2 + sel.length); });
            }}
            title="Wrap text as a scenario or action beat (**...**)"
            className="hina-chip shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium"
          >
            <span className="opacity-60">**</span> Scenario
          </button>
          <button
            type="button"
            onClick={() => {
              const el = textareaRef.current;
              const prefix = value.length === 0 || value.endsWith("\n") ? "" : "\n";
              const next = `${value}${prefix}# `;
              onChange(next);
              requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(next.length, next.length); });
            }}
            title="Director instruction (# time skip, rename, scene change)"
            className="hina-chip shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium"
          >
            <span className="text-violet-400">#</span> Instruct
          </button>
          <button
            type="button"
            onClick={() => {
              const el = textareaRef.current;
              const start = el?.selectionStart ?? value.length;
              const end = el?.selectionEnd ?? value.length;
              const sel = value.slice(start, end);
              const next = `${value.slice(0, start)}"${sel}"${value.slice(end)}`;
              onChange(next);
              requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(start + 1, start + 1 + sel.length); });
            }}
            title="Spoken dialogue"
            className="hina-chip shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium"
          >
            <span className="opacity-60">"</span> Dialogue
          </button>
          <button
            type="button"
            onClick={() => {
              const el = textareaRef.current;
              const next = `${value ? value + "\n" : ""}# Time skip: a few days later. `;
              onChange(next);
              requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(next.length, next.length); });
            }}
            className="hina-chip shrink-0 rounded-full px-2.5 py-1 text-[11px] opacity-80 hover:opacity-100"
          >
            +Few days
          </button>
          <button
            type="button"
            onClick={() => {
              const el = textareaRef.current;
              const next = `${value ? value + "\n" : ""}# Time skip: 1 year later. `;
              onChange(next);
              requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(next.length, next.length); });
            }}
            className="hina-chip shrink-0 rounded-full px-2.5 py-1 text-[11px] opacity-80 hover:opacity-100"
          >
            +1 year
          </button>
        </div>
      )}
      <form onSubmit={handleSubmit} className="relative mx-auto w-full max-w-3xl">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(event) => {
            const selected = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            if (selected.length) onFilesSelected(selected);
          }}
          aria-label="Choose files to attach"
        />
        {slashQuery !== undefined && <div role="listbox" aria-label="Dione commands and skills" className="absolute z-30 mb-2 max-h-72 w-[min(28rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-2 shadow-xl dark:border-zinc-700 dark:bg-zinc-900" style={{ bottom: "calc(100% - .5rem)" }}>
          <div className="flex items-center gap-2 px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-400"><Command className="h-3 w-3" />Commands & skills</div>
          {filteredCommands.length ? filteredCommands.map((command) => <button key={`${command.category}-${command.id}`} type="button" role="option" aria-selected="false" onClick={() => { onChange(command.value); textareaRef.current?.focus(); }} className="flex w-full items-start gap-2 rounded-xl px-2.5 py-2 text-left transition hover:bg-zinc-100 dark:hover:bg-zinc-800">
            <span className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-lg ${command.category === "skill" ? "bg-violet-500/10 text-violet-500" : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"}`}><span className="text-xs">{command.category === "skill" ? "✦" : "/"}</span></span>
            <span className="min-w-0"><span className="block text-xs font-medium text-zinc-800 dark:text-zinc-100">{command.label}</span><span className="mt-0.5 block text-[10px] leading-relaxed text-zinc-500 dark:text-zinc-400">{command.description}</span></span>
          </button>) : <p className="px-2.5 py-3 text-xs text-zinc-500">No matching commands. Try another name.</p>}
        </div>}
        <div className={`hina-composer relative flex flex-col rounded-[26px] ${disabled ? "opacity-55" : ""}`}>
          {(files.length > 0 || isUploadingFiles) && <div className="flex flex-wrap gap-2 px-3 pt-3" aria-label="Attached files">
            {files.map((file) => <div key={file.id} className="flex max-w-full items-center gap-2 rounded-xl border border-zinc-200 bg-white px-2.5 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-950">
              <FileIcon className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
              <span className="max-w-48 truncate text-zinc-700 dark:text-zinc-200" title={file.filename}>{file.filename}</span>
              <span className="shrink-0 text-zinc-400">{formatFileSize(file.size)}</span>
              <button type="button" onClick={() => onRemoveFile(file.id)} className="rounded p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-100" aria-label={`Remove ${file.filename}`} title="Remove file"><X className="h-3.5 w-3.5" /></button>
            </div>)}
            {isUploadingFiles && <span className="inline-flex items-center gap-2 rounded-xl bg-indigo-500/10 px-2.5 py-1.5 text-xs text-indigo-600 dark:text-indigo-300"><span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-r-transparent" />Saving files…</span>}
          </div>}
          <div className="flex items-end gap-1.5 px-2 py-1.5 sm:px-2.5">
            <button
              type="button"
              title="Attach files (up to 10, 50 MB each)"
              aria-label="Attach file"
              disabled={isBusy || isUploadingFiles}
              onClick={() => fileInputRef.current?.click()}
              className="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-500 transition-colors hover:bg-zinc-200/70 hover:text-zinc-800 disabled:opacity-40 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white"
            >
              <Paperclip className="h-4 w-4" />
            </button>

            <textarea
              ref={textareaRef}
              rows={1}
              value={value}
              disabled={disabled}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={placeholder ?? `Ask Dione (${modeInfo.label})…`}
              aria-label="Message input"
              maxLength={4000}
              className="max-h-44 min-h-9 flex-1 resize-none bg-transparent px-1.5 py-1.5 text-[15px] leading-6 text-zinc-900 outline-none placeholder:text-zinc-400 disabled:cursor-not-allowed dark:text-[#e3e3e3] dark:placeholder:text-zinc-500 chat-scroll"
            />

            <button
              type="button"
              onClick={() => onCrossModeContextChange(!allowCrossModeContext)}
              disabled={disabled}
              title={allowCrossModeContext ? "Cross-mode memory is ON (click to restrict to this mode only)" : "Cross-mode memory is OFF (this mode only — click to allow)"}
              aria-label="Toggle cross-mode context"
              aria-pressed={allowCrossModeContext}
              className={`mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors ${
                allowCrossModeContext
                  ? "bg-violet-500/20 text-violet-600 dark:text-violet-300"
                  : "text-zinc-400 hover:bg-zinc-200/70 hover:text-zinc-700 dark:hover:bg-white/10 dark:hover:text-zinc-200"
              }`}
            >
              <ArrowRightLeft className="h-3.5 w-3.5" />
            </button>

            {isStreaming ? (
              <button
                type="submit"
                aria-label="Stop generating"
                title="Stop generating"
                className="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-rose-500 text-white shadow-sm transition-all hover:bg-rose-400 active:scale-95"
              >
                <Square className="h-3 w-3 fill-current" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={isBusy || isUploadingFiles || (!value.trim() && files.length === 0)}
                aria-label="Send message"
                title="Send (Enter)"
                className="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-white shadow-sm transition-all hover:bg-zinc-700 active:scale-95 disabled:cursor-not-allowed disabled:opacity-30 dark:bg-white dark:text-[#131314] dark:hover:bg-zinc-200"
              >
                <SendHorizontal className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
        {fileError && <p role="alert" className="mx-2 mt-1.5 text-xs text-rose-600 dark:text-rose-400">{fileError}</p>}
      </form>
    </div>
  );
}

function formatFileSize(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}
