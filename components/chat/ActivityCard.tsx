"use client";

import { useEffect, useState } from "react";
import { ChevronDown, Sparkles } from "lucide-react";
import type { ChatActivityFeedItem, ChatToolActivity } from "@/interface";

interface ActivityCardProps {
  activityStatus?: string;
  activityFeed?: ChatActivityFeedItem[];
  progressMessages?: string[];
  activity?: ChatToolActivity[];
  active?: boolean;
}

export function ActivityCard({
  activityStatus,
  activityFeed,
  progressMessages = [],
  activity = [],
  active = false,
}: ActivityCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);

  const entries: ChatActivityFeedItem[] = activityFeed?.length
    ? activityFeed
    : [
        ...progressMessages.map((label, index) => ({ id: `progress-${index}`, kind: "progress" as const, label })),
        ...activity.map((item) => ({ id: item.id, kind: "tool" as const, tool: item.tool, label: item.label, status: item.status })),
      ];

  if (!entries.length) return null;

  const compactEntries: Array<{ entry: ChatActivityFeedItem; count: number }> = [];
  for (const entry of entries) {
    const previous = compactEntries[compactEntries.length - 1];
    if (
      previous &&
      previous.entry.kind === entry.kind &&
      previous.entry.label === entry.label &&
      previous.entry.status === entry.status
    ) {
      previous.entry = entry;
      previous.count += 1;
    } else {
      compactEntries.push({ entry, count: 1 });
    }
  }

  const toolCount = entries.filter((entry) => entry.kind === "tool").length;
  const activeEntry = [...entries].reverse().find((entry) => entry.kind === "tool" && entry.status === "running");
  const currentStatus = active
    ? activeEntry?.label || activityStatus || "Working on it…"
    : toolCount
      ? `${toolCount} ${toolCount === 1 ? "step" : "steps"}`
      : "Done";

  return (
    <section
      aria-live="polite"
      aria-label="Thinking"
      className="w-fit min-w-[200px] max-w-full rounded-xl border border-black/[0.06] bg-black/[0.02] dark:border-white/[0.06] dark:bg-white/[0.02]"
    >
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        className="flex h-9 w-full items-center gap-2 px-3 text-left text-xs transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.03] rounded-xl"
      >
        {active ? (
          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-violet-400" />
        ) : (
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-violet-400/90" />
        )}
        <span className="shrink-0 font-medium text-zinc-700 dark:text-zinc-200">
          {active ? "Thinking" : "Thought"}
        </span>
        <span className="min-w-0 flex-1 truncate text-zinc-500 dark:text-zinc-400">
          {currentStatus}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform duration-150 ${
            expanded ? "rotate-180" : ""
          }`}
        />
      </button>

      {expanded && !!compactEntries.length && (
        <ol className="space-y-1 border-t border-black/[0.05] px-3 py-2 dark:border-white/[0.05]">
          {compactEntries.slice(-8).map(({ entry, count }) => {
            const isRunning = entry.kind === "tool" && entry.status === "running";
            const isError = entry.kind === "tool" && entry.status === "error";
            const seconds = Math.round(
              (entry.elapsedMs ?? (isRunning && entry.startedAt ? now - entry.startedAt : 0)) / 1000,
            );
            return (
              <li
                key={entry.id}
                className="flex min-w-0 items-center gap-2 text-[11.5px] text-zinc-500 dark:text-zinc-400"
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    isError ? "bg-rose-400" : isRunning ? "animate-pulse bg-violet-400" : "bg-emerald-400/80"
                  }`}
                />
                <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                {entry.kind === "tool" && (
                  <span className="shrink-0 tabular-nums text-[10.5px] text-zinc-500">
                    {seconds}s
                  </span>
                )}
                {count > 1 && <span className="shrink-0 text-[10.5px] tabular-nums">×{count}</span>}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
