"use client";

import React from "react";
import { Bot, Code2, Radio, Sparkles, Swords } from "lucide-react";
import { CHAT_MODES, ChatMode } from "./types";

function getModeIcon(mode: ChatMode) {
  switch (mode) {
    case "rp":
      return Sparkles;
    case "coding":
      return Code2;
    case "agentic":
      return Bot;
    case "live":
      return Radio;
    case "chess":
      return Swords;
  }
}

interface EmptyStateProps {
  activeMode: ChatMode;
  onSelectMode: (mode: ChatMode) => void;
}

export function EmptyState({ activeMode, onSelectMode }: EmptyStateProps) {
  const currentMode = CHAT_MODES.find((m) => m.id === activeMode) ?? CHAT_MODES[0];

  return (
    <div className="mx-auto flex max-w-2xl flex-col items-center justify-center py-8 sm:py-14 text-center">
      <div
        className={`mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br ${currentMode.accentColor} text-white shadow-md`}
      >
        <Sparkles className="h-6 w-6" />
      </div>
      <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
        Ready when you are
      </h1>
      <p className="mt-2 max-w-md text-sm text-zinc-500 dark:text-zinc-400">
        Active mode:{" "}
        <span className="font-semibold text-zinc-800 dark:text-zinc-100">
          {currentMode.label}
        </span>{" "}
        — {currentMode.description}.
      </p>

      <div className="mt-7 grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2">
        {CHAT_MODES.filter((item) => item.id !== "chess").map((item) => {
          const Icon = getModeIcon(item.id);
          const isCurrent = item.id === activeMode;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectMode(item.id)}
              className={`group flex items-start gap-3 rounded-2xl border p-3.5 text-left transition-all shadow-2xs ${
                isCurrent
                  ? "border-indigo-400 dark:border-indigo-500/60 bg-indigo-50/40 dark:bg-indigo-950/20"
                  : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 hover:border-zinc-300 dark:hover:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-900"
              }`}
            >
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${item.accentColor} text-white`}
              >
                <Icon className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {item.label} Mode
                  </p>
                  <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
                    {item.tagline}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400 line-clamp-2">
                  {item.description}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
