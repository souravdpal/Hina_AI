"use client";

import React from "react";
import { Bot, Code2, Radio, Sparkles, Swords } from "lucide-react";
import { CHAT_MODES, ChatMode } from "./types";

function getModeIcon(mode: ChatMode) {
  switch (mode) {
    case "chess":
      return <Swords className="h-3.5 w-3.5" />;
    case "rp":
      return <Sparkles className="h-3.5 w-3.5" />;
    case "coding":
      return <Code2 className="h-3.5 w-3.5" />;
    case "agentic":
      return <Bot className="h-3.5 w-3.5" />;
    case "live":
      return <Radio className="h-3.5 w-3.5" />;
  }
}

interface ModeSelectorProps {
  selectedMode: ChatMode;
  onSelect: (mode: ChatMode) => void;
}

export function ModeSelector({ selectedMode, onSelect }: ModeSelectorProps) {
  return (
    <div
      role="radiogroup"
      aria-label="Chat modes"
      className="flex items-center gap-1 rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-zinc-100/80 dark:bg-zinc-900 p-1 overflow-x-auto max-w-full"
    >
      {CHAT_MODES.filter((mode) => mode.id !== "chess").map((mode) => {
        const isActive = mode.id === selectedMode;
        return (
          <button
            key={mode.id}
            type="button"
            role="radio"
            aria-checked={isActive}
            title={`${mode.label} — ${mode.description}`}
            onClick={() => onSelect(mode.id)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-all ${
              isActive
                ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-xs ring-1 ring-zinc-200/80 dark:ring-zinc-700"
                : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 hover:bg-white/50 dark:hover:bg-zinc-800/40"
            }`}
          >
            <span
              className={
                isActive
                  ? `flex h-4 w-4 items-center justify-center rounded-sm bg-gradient-to-br ${mode.accentColor} text-white`
                  : "flex h-4 w-4 items-center justify-center opacity-80"
              }
            >
              {getModeIcon(mode.id)}
            </span>
            <span>{mode.label}</span>
            {mode.id === "live" && (
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  isActive
                    ? "bg-emerald-500 animate-pulse"
                    : "bg-emerald-500/60"
                }`}
                aria-hidden="true"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
