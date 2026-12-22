"use client";

import React, { useState } from "react";
import { Bot, Check, ChevronDown, Code2, Radio, Sparkles, Swords } from "lucide-react";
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
  const [open, setOpen] = useState(false);
  const modes = CHAT_MODES.filter((mode) => mode.id !== "chess");
  const activeMode = modes.find((mode) => mode.id === selectedMode) ?? modes[0];

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Switch mode"
        className="hina-chip inline-flex h-8 items-center gap-2 rounded-xl px-2.5 text-xs font-medium whitespace-nowrap"
      >
        <span
          className={`flex h-4 w-4 items-center justify-center rounded-sm bg-gradient-to-br ${activeMode.accentColor} text-white`}
        >
          {getModeIcon(activeMode.id)}
        </span>
        <span>{activeMode.label}</span>
        {activeMode.id === "live" && (
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" aria-hidden="true" />
        )}
        <ChevronDown
          className={`h-3.5 w-3.5 opacity-60 transition-transform duration-150 ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <>
          <button
            type="button"
            aria-label="Close mode menu"
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-40 cursor-default"
          />
          <div
            role="listbox"
            aria-label="Chat modes"
            className="hina-glass-surface absolute left-0 top-10 z-50 w-60 overflow-hidden rounded-2xl p-1.5"
          >
            {modes.map((mode) => {
              const isActive = mode.id === selectedMode;
              return (
                <button
                  key={mode.id}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  onClick={() => {
                    onSelect(mode.id);
                    setOpen(false);
                  }}
                  className={`flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${
                    isActive
                      ? "bg-black/5 dark:bg-white/10"
                      : "hover:bg-black/5 dark:hover:bg-white/[0.06]"
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-gradient-to-br ${mode.accentColor} text-white`}
                  >
                    {getModeIcon(mode.id)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-xs font-medium">
                      <span>{mode.label}</span>
                      {mode.id === "live" && (
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" aria-hidden="true" />
                      )}
                    </span>
                    <span className="mt-0.5 block truncate text-[10.5px] opacity-60">
                      {mode.description}
                    </span>
                  </span>
                  {isActive && <Check className="mt-1 h-3.5 w-3.5 shrink-0 opacity-80" />}
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
