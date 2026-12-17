"use client";

import { useState } from "react";
import { Terminal } from "lucide-react";
import type { SkillGuiArtifact } from "@/interface";

export function TerminalCard({ artifact, conversationId = "" }: { artifact: SkillGuiArtifact; conversationId?: string }) {
  const [expanded, setExpanded] = useState(false);
  const [fullOutput, setFullOutput] = useState("");
  const previewOutput = [artifact.stdoutPreview, artifact.stderrPreview].filter(Boolean).join("\n\n");
  const success = artifact.exitCode === 0;
  const fullLogOutput = fullOutput.includes("\n\n") ? fullOutput.slice(fullOutput.indexOf("\n\n") + 2) : fullOutput;
  const visibleOutput = expanded && fullOutput ? fullLogOutput : previewOutput;
  return <section className="col-span-full overflow-hidden rounded-xl border border-zinc-200 bg-zinc-50 dark:border-white/[0.08] dark:bg-[#171719]">
    <div className="flex items-center gap-2 border-b border-zinc-200 bg-zinc-100/80 px-3 py-1.5 dark:border-white/[0.06] dark:bg-black/20">
      <Terminal className="h-3.5 w-3.5 text-zinc-500" />
      <span className="flex-1 text-[10px] font-medium uppercase tracking-wider text-zinc-500">Terminal</span>
      <span className={`text-[10px] font-semibold ${success ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>{artifact.exitCode === undefined ? "RUNNING" : `exit ${artifact.exitCode}`}</span>
      <span className="text-[10px] tabular-nums text-zinc-500">{artifact.durationMs ?? 0} ms</span>
    </div>
    <pre className="max-h-44 overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-[11px] leading-5 text-zinc-600 dark:text-zinc-300"><span className="text-sky-600 dark:text-sky-400">$ {artifact.command}</span>{"\n"}{visibleOutput || "(no output)"}</pre>
    {(artifact.truncated || artifact.changedFiles?.length) ? <div className="flex items-center justify-between gap-3 border-t border-zinc-200 px-3 py-1.5 text-[10px] text-zinc-500 dark:border-white/[0.06]">
      <span className="min-w-0 truncate">{artifact.changedFiles?.length ? `Changed: ${artifact.changedFiles.slice(0, 4).join(", ")}` : `${artifact.totalLines ?? 0} lines`}</span>
      {artifact.truncated && <button type="button" onClick={async () => {
        const next = !expanded;
        setExpanded(next);
        if (next && artifact.logPath && !fullOutput) {
          try {
            const response = await fetch(`/api/workspace?conversationId=${encodeURIComponent(conversationId)}&log=${encodeURIComponent(artifact.logPath)}`);
            const body = await response.json();
            if (response.ok && typeof body.content === "string") setFullOutput(body.content);
          } catch { /* Keep the compact preview available. */ }
        }
      }} aria-expanded={expanded} className="shrink-0 font-medium hover:text-zinc-800 dark:hover:text-zinc-200">{expanded ? "Collapse" : "Full output"}</button>}
    </div> : null}
  </section>;
}
