"use client";

import { ExternalLink, Globe } from "lucide-react";
import type { SkillGuiArtifact } from "./types";

export function SiteViewer({ artifact }: { artifact: SkillGuiArtifact }) {
  const rawUrl = artifact.url?.trim() ?? "";
  const isRelative = rawUrl.startsWith("/") && !rawUrl.startsWith("//");
  let href = "";
  let hostname = "Website";

  try {
    const parsed = new URL(rawUrl, "https://hina.local");
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      href = isRelative ? `${parsed.pathname}${parsed.search}${parsed.hash}` : parsed.href;
      hostname = isRelative ? "This workspace" : parsed.hostname;
    }
  } catch {
    // Invalid URLs remain non-clickable.
  }

  if (!href) return null;

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="col-span-full flex min-w-0 items-center gap-3 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-3 transition hover:border-indigo-300 hover:bg-indigo-50 dark:border-zinc-800 dark:bg-zinc-950 dark:hover:border-indigo-500/50 dark:hover:bg-indigo-500/10"
    >
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white text-indigo-500 dark:bg-zinc-900">
        <Globe className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-zinc-800 dark:text-zinc-100">
          {artifact.label || hostname}
        </span>
        <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
          {artifact.description || hostname}
        </span>
      </span>
      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-300">
        Open <ExternalLink className="h-3.5 w-3.5" />
      </span>
    </a>
  );
}
