"use client";
import { useEffect, useState } from "react";
import { ArrowLeft, FileText, Film, Folder, HardDrive, Image as ImgIcon, Music, Search, Terminal, X } from "lucide-react";

type Entry = { name: string; path: string; isDir: boolean; size: number; kind: "dir" | "video" | "image" | "audio" | "pdf" | "text" | "other" };

export function PcExplorerModal({ open, onClose, onAskAbout }: { open: boolean; onClose: () => void; onAskAbout?: (prompt: string) => void }) {
  const [roots, setRoots] = useState<string[]>([]);
  const [cwd, setCwd] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Entry | null>(null);
  const [previewText, setPreviewText] = useState("");
  const [note, setNote] = useState("");
  const [cmd, setCmd] = useState("ls -la");
  const [termOut, setTermOut] = useState("");
  const [termErr, setTermErr] = useState("");
  const [termOpen, setTermOpen] = useState(false);

  const load = async (target = "", search = "") => {
    const qs = search.trim()
      ? `?action=search&q=${encodeURIComponent(search.trim())}`
      : `?action=list${target ? `&path=${encodeURIComponent(target)}` : ""}`;
    const res = await fetch(`/api/pc${qs}`);
    const data = await res.json();
    if (!data.ok) { setNote(data.error || "Could not load PC files."); return; }
    setRoots(data.roots || []);
    setNote(data.note || "");
    if (data.cwd) setCwd(data.cwd);
    setEntries(data.entries || []);
  };

  useEffect(() => { if (open) load(); }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const openEntry = async (e: Entry) => {
    if (e.isDir) { setQuery(""); load(e.path); return; }
    setSelected(e);
    setPreviewText("");
    if (e.kind === "text") {
      const r = await fetch(`/api/pc?action=read&path=${encodeURIComponent(e.path)}`);
      const d = await r.json();
      setPreviewText(d.ok ? d.content : d.error || "Cannot preview.");
    }
  };

  const runCmd = async (override?: string) => {
    const c = (override ?? cmd).trim();
    if (!c) return;
    setTermOpen(true); setTermErr(""); setTermOut("Running...");
    const r = await fetch("/api/pc", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ command: c, cwd }) });
    const d = await r.json();
    if (!d.ok) { setTermOut(""); setTermErr(d.error || "Blocked."); return; }
    setTermOut(d.stdout || "(no output)");
    if (d.stderr) setTermErr(d.stderr);
  };

  const parentDir = () => {
    const p = cwd.split("/").slice(0, -1).join("/") || "/";
    if (roots.some((r) => p === r || p.startsWith(r + "/") || r === cwd)) load(p);
  };

  const iconFor = (k: Entry["kind"]) =>
    k === "dir" ? <Folder className="h-4 w-4 text-indigo-400 shrink-0" />
    : k === "video" ? <Film className="h-4 w-4 text-rose-400 shrink-0" />
    : k === "image" ? <ImgIcon className="h-4 w-4 text-cyan-400 shrink-0" />
    : k === "audio" ? <Music className="h-4 w-4 text-emerald-400 shrink-0" />
    : <FileText className="h-4 w-4 opacity-60 shrink-0" />;

  if (!open) return null;
  const streamUrl = selected ? `/api/pc/stream?path=${encodeURIComponent(selected.path)}` : "";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm" onClick={onClose}>
      <div className="hina-glass-surface flex h-[86dvh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-white/15 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-2 min-w-0">
            <HardDrive className="h-4 w-4 text-indigo-400 shrink-0" />
            <span className="text-sm font-semibold truncate">My PC (Read-Only)</span>
            <span className="hidden sm:inline truncate text-[11px] font-mono opacity-55">{cwd}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={() => setTermOpen((v) => !v)} className="hina-chip inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs">
              <Terminal className="h-3.5 w-3.5" /> Terminal
            </button>
            <button type="button" onClick={onClose} className="hina-chip rounded-full p-1.5" aria-label="Close"><X className="h-4 w-4" /></button>
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          <div className="flex min-h-0 w-full sm:w-72 flex-col border-b sm:border-b-0 sm:border-r border-white/10">
            <div className="flex gap-1.5 p-2.5">
              <button type="button" onClick={parentDir} className="hina-chip rounded-xl px-2 py-1.5" title="Up"><ArrowLeft className="h-3.5 w-3.5" /></button>
              <div className="relative flex-1">
                <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 opacity-50" />
                <input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Enter" && load(cwd, query)}
                  placeholder="Find files…" className="hina-glass-subtle w-full rounded-xl py-1.5 pl-8 pr-2 text-xs outline-none" />
              </div>
            </div>
            {roots.length > 1 && (
              <div className="flex gap-1 overflow-x-auto px-2.5 pb-2 hina-no-scrollbar">
                {roots.map((r) => (
                  <button key={r} type="button" onClick={() => load(r)} className="hina-chip shrink-0 rounded-full px-2 py-0.5 text-[10px] font-mono">
                    {r.split("/").pop() || r}
                  </button>
                ))}
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 space-y-0.5">
              {note && <div className="p-3 text-xs opacity-70">{note}</div>}
              {entries.map((e) => (
                <button key={e.path} type="button" onClick={() => openEntry(e)}
                  className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs hover:bg-white/10 ${selected?.path === e.path ? "bg-indigo-500/20" : ""}`}>
                  {iconFor(e.kind)}
                  <span className="truncate flex-1">{e.name}</span>
                  {!e.isDir && <span className="text-[10px] opacity-45 tabular-nums">{e.size > 1048576 ? `${(e.size / 1048576).toFixed(1)}M` : `${Math.max(1, Math.round(e.size / 1024))}K`}</span>}
                </button>
              ))}
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-auto p-4">
            {!selected && <p className="text-xs opacity-55">Select a video, image, audio file, PDF, or code file to preview.</p>}
            {selected && (
              <div className="flex w-full h-full flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-mono opacity-80">{selected.path}</span>
                  {onAskAbout && (
                    <button type="button" onClick={() => { onAskAbout(`Inspect this read-only local file and summarize it: ${selected.path}`); onClose(); }}
                      className="hina-chip shrink-0 rounded-full px-3 py-1 text-[11px]">Ask Dione</button>
                  )}
                </div>
                <div className="min-h-0 flex-1 overflow-auto rounded-2xl bg-black/30 p-2 flex items-center justify-center">
                  {selected.kind === "video" && <video key={streamUrl} src={streamUrl} controls autoPlay className="max-h-full max-w-full rounded-xl" />}
                  {selected.kind === "image" && <img src={streamUrl} alt={selected.name} className="max-h-full max-w-full rounded-xl object-contain" />}
                  {selected.kind === "audio" && <audio key={streamUrl} src={streamUrl} controls className="w-full max-w-md" />}
                  {selected.kind === "pdf" && <iframe src={streamUrl} title={selected.name} className="h-full w-full rounded-xl" />}
                  {selected.kind === "text" && <pre className="h-full w-full overflow-auto whitespace-pre-wrap p-2 text-xs font-mono opacity-90">{previewText}</pre>}
                  {selected.kind === "other" && <a href={streamUrl} target="_blank" rel="noreferrer" className="hina-chip rounded-full px-4 py-2 text-xs">Open raw file</a>}
                </div>
              </div>
            )}
          </div>
        </div>

        {termOpen && (
          <div className="border-t border-white/10 bg-black/40 p-3 space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {["ls -la", "df -h", "free -h", "git status", "uname -a"].map((preset) => (
                <button key={preset} type="button" onClick={() => { setCmd(preset); runCmd(preset); }} className="hina-chip rounded-full px-2.5 py-0.5 text-[10px] font-mono">{preset}</button>
              ))}
            </div>
            <div className="flex gap-1.5">
              <input value={cmd} onChange={(e) => setCmd(e.target.value)} onKeyDown={(e) => e.key === "Enter" && runCmd()}
                placeholder="Read-only command (ls, find, grep, cat, head, df, free, git status)…"
                className="hina-glass-subtle flex-1 rounded-xl px-3 py-1.5 text-xs font-mono outline-none" />
              <button type="button" onClick={() => runCmd()} className="hina-chip rounded-xl px-3 py-1.5 text-xs">Run</button>
            </div>
            {(termOut || termErr) && (
              <pre className="max-h-36 overflow-auto rounded-xl bg-black/50 p-2 text-[11px] font-mono whitespace-pre-wrap">
                {termOut}{termErr ? `
[stderr]
${termErr}` : ""}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
