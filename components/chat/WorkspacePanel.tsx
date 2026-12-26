"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Files, Gauge, RefreshCw, Terminal, X } from "lucide-react";
import type { SkillGuiArtifact } from "@/interface";
import { DiffCard } from "./DiffCard";

type WorkspaceData = {
  manifest?: { files?: Record<string, { state?: string; size?: number; updatedAt?: string; originZip?: string }> };
  trees?: Record<string, Array<{ path: string; size: number; updatedAt: string }>>;
  recentLogs?: Array<{ path: string; command: string; exitCode: number | null; durationMs: number | null; output: string; truncated: boolean; updatedAt: string }>;
  containerStatus?: "running" | "stopped" | "not_created" | "unavailable";
};
type Tab = "Files" | "Changes" | "Terminal" | "System";

export function WorkspacePanel({ open, onClose, conversationId, networkPolicy, onCount }: { open: boolean; onClose: () => void; conversationId: string; networkPolicy: string; onCount?: (count: number) => void }) {
  const [tab, setTab] = useState<Tab>("Files");
  const [data, setData] = useState<WorkspaceData | null>(null);
  const [error, setError] = useState("");
  const [selectedDiff, setSelectedDiff] = useState<SkillGuiArtifact | null>(null);
  const [fullLogs, setFullLogs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!open || !conversationId) return;
    let active = true;
    const refresh = async () => {
      try {
        const logsOnly = tab === "Terminal";
        const response = await fetch(`/api/workspace?conversationId=${encodeURIComponent(conversationId)}${logsOnly ? "&logsOnly=1" : ""}`, { cache: "no-store" });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Workspace unavailable");
        if (!active) return;
        setData((prior) => logsOnly ? { ...prior, recentLogs: body.recentLogs, containerStatus: body.containerStatus } : body);
        setError("");
        const manifestFiles = Object.values(body.manifest?.files ?? {}) as Array<{ state?: string }>;
        if (!logsOnly) onCount?.(manifestFiles.filter((file) => ["modified", "added", "deleted", "exported"].includes(file.state ?? "")).length);
      } catch (reason) { if (active) setError(reason instanceof Error ? reason.message : "Workspace unavailable"); }
    };
    void refresh();
    const poll = tab === "Terminal" ? window.setInterval(() => void refresh(), 3_000) : undefined;
    return () => { active = false; if (poll) window.clearInterval(poll); };
  }, [open, conversationId, nonce, tab, onCount]);
  const files = useMemo(() => Object.entries(data?.manifest?.files ?? {}), [data]);
  const changed = files.filter(([, file]) => ["modified", "added", "deleted"].includes(file.state ?? "")).length;
  const diskBytes = Object.values(data?.trees ?? {}).flat().reduce((sum, file) => sum + file.size, 0);
  if (!open) return null;
  const openDiff = async (projectRelative: string) => {
    setSelectedDiff(null);
    const response = await fetch(`/api/workspace?conversationId=${encodeURIComponent(conversationId)}&path=${encodeURIComponent(projectRelative)}`, { cache: "no-store" });
    const body = await response.json();
    if (response.ok) setSelectedDiff({ kind: "diff", path: `project/${projectRelative}`, diff: body.diff ?? "", state: body.state });
  };
  const rebuild = async () => {
    setBusy(true);
    try {
      const response = await fetch("/api/workspace", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ conversationId, action: "rebuild" }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not rebuild workspace");
      setNonce((value) => value + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not rebuild workspace"); }
    finally { setBusy(false); }
  };
  const setContainerAction = async (action: "recreate-container" | "destroy-container") => {
    if (action === "destroy-container" && !window.confirm("Remove this chat's Docker container? Workspace files will be kept.")) return;
    setBusy(true);
    try {
      const response = await fetch("/api/workspace", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ conversationId, action }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not update Docker workspace");
      setNonce((value) => value + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update Docker workspace"); }
    finally { setBusy(false); }
  };
  return <>
    <button aria-label="Close workspace panel" onClick={onClose} className="fixed inset-0 z-30 bg-black/20 backdrop-blur-[1px] md:hidden" />
    <aside className="fixed inset-y-0 right-0 z-40 flex w-full max-w-[400px] flex-col border-l border-zinc-200 bg-white shadow-2xl dark:border-white/[0.08] dark:bg-[#171719] md:relative md:z-10 md:w-[360px] md:shrink-0 md:max-w-none md:shadow-none">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-zinc-200 px-4 dark:border-white/[0.06]">
        <Files className="h-4 w-4 text-zinc-500" /><h2 className="flex-1 text-sm font-semibold">Workspace <span className="ml-1 rounded-full bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-500 dark:bg-zinc-800">{changed}</span></h2>
        <button type="button" onClick={() => setNonce((value) => value + 1)} aria-label="Refresh workspace" className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"><RefreshCw className="h-3.5 w-3.5" /></button>
        <button type="button" onClick={onClose} aria-label="Close workspace" className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"><X className="h-4 w-4" /></button>
      </header>
      <nav className="flex shrink-0 gap-1 border-b border-zinc-200 px-2 py-2 dark:border-white/[0.06]">{(["Files", "Changes", "Terminal", "System"] as Tab[]).map((name) => <button key={name} onClick={() => setTab(name)} className={`rounded-lg px-2.5 py-1.5 text-[11px] font-medium ${tab === name ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900" : "text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"}`}>{name}</button>)}</nav>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {error && <div className="mb-3 flex gap-2 rounded-lg bg-rose-50 p-2.5 text-xs text-rose-700 dark:bg-rose-950/30 dark:text-rose-300"><AlertCircle className="h-4 w-4 shrink-0" />{error}</div>}
        {tab === "Files" && <div className="space-y-4">{([ ["Project", "project"], ["Original Copies", "input_copies"], ["Exports", "exports"] ] as const).map(([label, key]) => <section key={key}><h3 className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">{label}</h3>{data?.trees?.[key]?.length ? <ul className="space-y-0.5">{data.trees[key].map((file) => <li key={file.path} className="truncate rounded px-2 py-1.5 font-mono text-[11px] text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800" title={`${file.path} · ${file.size} bytes`}>{file.path}</li>)}</ul> : <p className="px-2 text-[11px] text-zinc-400">No files</p>}</section>)}</div>}
        {tab === "Changes" && <div className="space-y-2">{files.filter(([name, item]) => name.startsWith("project/") && ["modified", "added", "deleted"].includes(item.state ?? "")).map(([name, item]) => { const relative = name.slice("project/".length); return <button key={name} onClick={() => void openDiff(relative)} className="flex w-full items-center gap-2 rounded-lg border border-zinc-200 px-2.5 py-2 text-left hover:bg-zinc-50 dark:border-white/[0.06] dark:hover:bg-zinc-800/60"><span className="min-w-0 flex-1 truncate font-mono text-[11px]">{relative}</span><span className="text-[10px] capitalize text-amber-600">{item.state}</span></button>; })}{selectedDiff && <DiffCard artifact={selectedDiff} conversationId={conversationId} />}{!changed && <p className="text-xs text-zinc-500">No changed files.</p>}</div>}
        {tab === "Terminal" && <div className="overflow-hidden rounded-xl border border-zinc-800 bg-[#0b0d10] text-zinc-200"><div className="flex items-center gap-2 border-b border-white/[0.08] px-3 py-2 text-[10px] font-medium uppercase tracking-wider text-zinc-500"><Terminal className="h-3.5 w-3.5" />Recent terminal activity <span className="ml-auto normal-case tracking-normal">Auto refresh</span></div>{data?.recentLogs?.length ? <div className="divide-y divide-white/[0.06]">{data.recentLogs.map((item) => <details key={item.path} className="group" onToggle={(event) => {
          if (!(event.currentTarget as HTMLDetailsElement).open || fullLogs[item.path]) return;
          void fetch(`/api/workspace?conversationId=${encodeURIComponent(conversationId)}&log=${encodeURIComponent(item.path)}`, { cache: "no-store" }).then(async (response) => {
            const body = await response.json();
            if (response.ok && typeof body.content === "string") setFullLogs((previous) => ({ ...previous, [item.path]: body.content }));
          }).catch(() => {});
        }}><summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-[10px]"><span className={item.exitCode === 0 ? "text-emerald-400" : item.exitCode === null ? "animate-pulse text-sky-400" : "text-rose-400"}>{item.exitCode === null ? "running" : `exit ${item.exitCode}`}</span><span className="min-w-0 flex-1 truncate font-mono text-zinc-300">$ {item.command}</span><time className="shrink-0 text-zinc-600">{new Date(item.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time></summary><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words border-t border-white/[0.05] px-3 py-2 font-mono text-[10px] leading-4 text-zinc-400">{fullLogs[item.path] ?? item.output}</pre></details>)}</div> : <p className="p-4 text-xs text-zinc-500">Commands run by Dione will appear here.</p>}</div>}
        {tab === "System" && <div className="space-y-3"><div className="rounded-xl border border-zinc-200 p-3 dark:border-white/[0.06]"><div className="mb-2 flex items-center gap-2 text-xs font-semibold"><Gauge className="h-4 w-4 text-sky-500" />Sandbox status</div><p className="text-[11px] text-zinc-500">Docker workspace · <span className="capitalize">{(data?.containerStatus ?? "not_created").replaceAll("_", " ")}</span> · {(diskBytes / (1024 * 1024)).toFixed(1)} MiB</p><p className="mt-2 text-[11px] text-zinc-500">Network policy: <span className="rounded-full bg-zinc-100 px-2 py-0.5 capitalize dark:bg-zinc-800">{networkPolicy}</span></p><p className="mt-2 text-[11px] text-zinc-500">Published dev servers are reachable from this computer at the localhost URL shown in terminal logs.</p></div><button disabled={busy} onClick={() => void setContainerAction("recreate-container")} className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs font-medium hover:bg-zinc-50 disabled:opacity-50 dark:border-white/[0.08] dark:hover:bg-zinc-800">{busy ? "Working…" : "Replace container (next command recreates it)"}</button><button disabled={busy} onClick={() => void setContainerAction("destroy-container")} className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50 dark:border-white/[0.08] dark:hover:bg-zinc-800">Destroy container (keep files)</button><button disabled={busy} onClick={() => void rebuild()} className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs font-medium hover:bg-zinc-50 disabled:opacity-50 dark:border-white/[0.08] dark:hover:bg-zinc-800">{busy ? "Working…" : "Repair workspace folders"}</button></div>}
      </div>
    </aside>
  </>;
}
