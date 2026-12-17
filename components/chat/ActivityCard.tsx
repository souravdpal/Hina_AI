"use client";

import { useEffect, useState } from "react";
import { Check, ChevronDown, CircleAlert, Loader2, Search, Sparkles, Terminal } from "lucide-react";
import type { ChatActivityFeedItem, ChatToolActivity } from "@/interface";

interface ActivityCardProps {
  activityStatus?: string;
  activityFeed?: ChatActivityFeedItem[];
  progressMessages?: string[];
  activity?: ChatToolActivity[];
  active?: boolean;
}

function stepKind(entry: ChatActivityFeedItem) {
  const text = `${entry.tool ?? ""} ${entry.label}`.toLocaleLowerCase();
  if (/permission|approval/.test(text)) return "Permission";
  if (/transcript/.test(text)) return "Transcript";
  if (/youtube|video/.test(text)) return "YouTube";
  if (/diff/.test(text)) return "Diff";
  if (/verify|typecheck|compile|test/.test(text)) return "Verify";
  if (/export|download/.test(text)) return "Export";
  if (/web|search|fetch/.test(text)) return "Web";
  if (/shell|terminal|run command/.test(text)) return "Shell";
  return entry.kind === "progress" ? "Step" : "Tool";
}

export function ActivityCard({ activityStatus, activityFeed, progressMessages = [], activity = [], active = false }: ActivityCardProps) {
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
    if (previous && previous.entry.kind === entry.kind && previous.entry.label === entry.label && previous.entry.status === entry.status) {
      previous.entry = entry;
      previous.count += 1;
    } else {
      compactEntries.push({ entry, count: 1 });
    }
  }
  const toolCount = entries.filter((entry) => entry.kind === "tool").length;
  const activeEntry = [...entries].reverse().find((entry) => entry.kind === "tool" && entry.status === "running");
  const currentStatus = active
    ? activeEntry?.label || activityStatus || "Working through the request"
    : toolCount ? `${toolCount} ${toolCount === 1 ? "step" : "steps"} completed` : "Finished";

  return (
    <section
      aria-live="polite"
      aria-label="Thinking"
      className={`relative overflow-hidden rounded-2xl border shadow-sm transition-colors ${
        active
          ? "border-violet-200/80 bg-white/95 shadow-violet-950/[0.03] dark:border-violet-400/25 dark:bg-zinc-900/95 dark:shadow-black/10"
          : "border-zinc-200/80 bg-zinc-50/90 dark:border-zinc-800 dark:bg-zinc-900/80"
      }`}
    >
      <button type="button" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded} className="flex min-h-10 w-full items-center gap-2.5 px-3 text-left transition-colors hover:bg-zinc-100/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-400/70 dark:hover:bg-zinc-800/45">
        {active ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-violet-500" /> : <Sparkles className="h-4 w-4 shrink-0 text-violet-500" />}
        <span className="shrink-0 text-xs font-semibold text-zinc-800 dark:text-zinc-100">Thinking</span>
        <span className={`min-w-0 flex-1 truncate text-xs ${active ? "text-zinc-600 dark:text-zinc-300" : "text-zinc-500 dark:text-zinc-400"}`}>{currentStatus}</span>
        {toolCount > 0 && <span className="hidden shrink-0 rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-medium tabular-nums text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400 sm:inline-flex">{toolCount} {toolCount === 1 ? "step" : "steps"}</span>}
        <ChevronDown className={`h-4 w-4 shrink-0 text-zinc-400 transition-transform ${expanded ? "rotate-180" : ""}`} />
      </button>
      {expanded && !!compactEntries.length && (
        <ol className="mx-3 mb-3 mt-0.5 max-h-40 space-y-0.5 overflow-y-auto border-l border-zinc-200 pl-3 dark:border-zinc-700">
          {compactEntries.slice(-8).map(({ entry, count }, index) => (
            <li key={entry.id} className="flex min-w-0 items-center gap-2 rounded-lg px-1 py-1 text-xs text-zinc-500 dark:text-zinc-400">
              <span className="w-4 shrink-0 text-right text-[10px] tabular-nums text-zinc-400">{index + 1}.</span>
              {entry.kind === "progress" ? <Sparkles className="h-3.5 w-3.5 shrink-0 text-violet-400" /> : entry.status === "running" ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-violet-500" /> : entry.status === "error" ? <CircleAlert className="h-3.5 w-3.5 shrink-0 text-rose-500" /> : entry.tool === "web_search" ? <Search className="h-3.5 w-3.5 shrink-0 text-emerald-500" /> : entry.tool === "run_skill" ? <Terminal className="h-3.5 w-3.5 shrink-0 text-violet-500" /> : <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />}
              <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${stepKind(entry) === "Web" ? "bg-emerald-500/10 text-emerald-500" : stepKind(entry) === "YouTube" ? "bg-rose-500/10 text-rose-500" : stepKind(entry) === "Permission" ? "bg-amber-500/10 text-amber-500" : stepKind(entry) === "Step" ? "bg-violet-500/10 text-violet-500" : "bg-sky-500/10 text-sky-500"}`}>{stepKind(entry)}</span>
              <span className="min-w-0 flex-1 truncate">{entry.label}</span>
              {entry.kind === "tool" && <span className="shrink-0 tabular-nums text-[10px] text-zinc-400">{Math.round((entry.elapsedMs ?? (entry.status === "running" && entry.startedAt ? now - entry.startedAt : 0)) / 1000)}s</span>}
              {count > 1 && <span className="shrink-0 text-[10px] tabular-nums text-zinc-400">×{count}</span>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
