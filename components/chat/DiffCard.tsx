"use client";

import { useState } from "react";
import { Check, Download, RotateCcw } from "lucide-react";
import type { SkillGuiArtifact } from "@/interface";

export function DiffCard({ artifact, conversationId = "" }: { artifact: SkillGuiArtifact; conversationId?: string }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const rows = (artifact.diff ?? "").split("\n");
  const revert = async () => {
    setBusy(true);
    try {
      const relativePath = (artifact.path ?? "").replace(/^project\//, "");
      const response = await fetch("/api/workspace", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ conversationId, action: "revert", path: relativePath }) });
      const body = await response.json();
      setMessage(response.ok ? "Reverted to original" : body.error || "Could not revert");
    } catch { setMessage("Could not reach the workspace"); }
    finally { setBusy(false); }
  };
  const downloadUrl = `/api/skill-output?skill_id=manage-files&path=${encodeURIComponent(`sessions/${conversationId}/${artifact.path ?? ""}`)}`;
  return <section className="col-span-full overflow-hidden rounded-xl border border-zinc-200 dark:border-white/[0.08]">
    <div className="flex items-center gap-2 border-b border-zinc-200 bg-zinc-50 px-3 py-2 dark:border-white/[0.06] dark:bg-[#171719]">
      <span className="min-w-0 flex-1 truncate font-mono text-xs">{artifact.path}</span>
      <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium capitalize text-amber-600 dark:text-amber-300">{artifact.state ?? "modified"}</span>
      <a href={downloadUrl} className="rounded-md p-1 text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-800" aria-label="Download changed file"><Download className="h-3.5 w-3.5" /></a>
      <button type="button" disabled={busy} onClick={revert} className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px] text-zinc-500 hover:bg-zinc-200 disabled:opacity-50 dark:hover:bg-zinc-800"><RotateCcw className="h-3 w-3" />Revert</button>
    </div>
    <pre className="max-h-80 overflow-auto bg-white p-3 font-mono text-[11px] leading-5 dark:bg-[#131314]">{rows.map((line, index) => <div key={index} className={line.startsWith("+") ? "text-emerald-600 dark:text-emerald-400" : line.startsWith("-") ? "text-rose-600 dark:text-rose-400" : line.startsWith("@@") ? "text-sky-600 dark:text-sky-300" : "text-zinc-600 dark:text-zinc-300"}>{line || " "}</div>)}</pre>
    {!!message && <p className="flex items-center gap-1 border-t border-zinc-200 px-3 py-2 text-[11px] text-zinc-500 dark:border-white/[0.06]">{message === "Reverted to original" && <Check className="h-3 w-3 text-emerald-500" />}{message}</p>}
  </section>;
}
