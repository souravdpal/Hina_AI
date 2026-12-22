"use client";
import { useRef, useState } from "react";
import {
  applyFontSettings, DEFAULT_FONT_SETTINGS, FONT_PRESETS,
  type CustomFont, type FontSettings, loadFontSettings,
  makeGoogleFont, saveFontSettings,
} from "@/lib/font-settings";

export function FontSettingsPanel() {
  const [s, setS] = useState<FontSettings>(() => loadFontSettings());
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);

  const commit = (next: FontSettings) => {
    setS(next); saveFontSettings(next); applyFontSettings(next);
  };

  const addGoogle = () => {
    const clean = name.trim();
    if (!clean) return;
    const cf = makeGoogleFont(clean);
    const list = s.customFonts.some((f) => f.id === cf.id) ? s.customFonts : [...s.customFonts, cf];
    commit({ ...s, family: cf.family, customFonts: list });
    setName("");
  };

  const onFile = (file: File) => {
    setErr("");
    if (file.size > 2.5 * 1024 * 1024) { setErr("Keep files under 2.5 MB."); return; }
    const id = `u-${Date.now()}`;
    const label = file.name.replace(/\.(ttf|woff2?|otf)$/i, "").replace(/[-_]+/g, " ");
    const r = new FileReader();
    r.onload = () => {
      const cf: CustomFont = { id, label, family: `'HinaCustom_${id}'`, source: "upload", url: String(r.result || "") };
      commit({ ...s, family: cf.family, customFonts: [...s.customFonts, cf] });
    };
    r.readAsDataURL(file);
  };

  const rm = (id: string) => {
    const t = s.customFonts.find((f) => f.id === id);
    const customFonts = s.customFonts.filter((f) => f.id !== id);
    commit({ ...s, customFonts, family: t && s.family === t.family ? DEFAULT_FONT_SETTINGS.family : s.family });
  };

  return (
    <div className="space-y-3 rounded-2xl border border-zinc-200/70 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] p-3.5 text-sm">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">Typography</span>
        <button type="button" onClick={() => commit(DEFAULT_FONT_SETTINGS)} className="hina-chip rounded-full px-2.5 py-0.5 text-[11px] opacity-75 hover:opacity-100">Reset</button>
      </div>

      <label className="block space-y-1">
        <div className="flex justify-between text-xs opacity-80"><span>Font size</span><span className="tabular-nums">{s.size}px</span></div>
        <input type="range" min={13} max={22} step={0.5} value={s.size} onChange={(e) => commit({ ...s, size: Number(e.target.value) })} className="w-full accent-indigo-400" />
      </label>

      <label className="block space-y-1">
        <div className="flex justify-between text-xs opacity-80"><span>Line spacing</span><span className="tabular-nums">{s.lineHeight.toFixed(2)}</span></div>
        <input type="range" min={1.35} max={1.9} step={0.05} value={s.lineHeight} onChange={(e) => commit({ ...s, lineHeight: Number(e.target.value) })} className="w-full accent-indigo-400" />
      </label>

      <div className="grid grid-cols-2 gap-1.5">
        {FONT_PRESETS.map((p) => (
          <button key={p.label} type="button" onClick={() => commit({ ...s, family: p.family })}
            className={`hina-chip flex items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs ${s.family === p.family ? "ring-1 ring-indigo-400/80 opacity-100" : "opacity-75 hover:opacity-100"}`}>
            <span className="truncate">{p.label}</span>
            <span className="ml-1 text-[10px] opacity-50">{p.kind}</span>
          </button>
        ))}
      </div>

      {s.customFonts.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {s.customFonts.map((cf) => (
            <div key={cf.id} className={`hina-chip flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ${s.family === cf.family ? "ring-1 ring-indigo-400/80" : ""}`}>
              <button type="button" onClick={() => commit({ ...s, family: cf.family })}>{cf.label}</button>
              <button type="button" onClick={() => rm(cf.id)} className="opacity-50 hover:opacity-100" aria-label={`Remove ${cf.label}`}>×</button>
            </div>
          ))}
        </div>
      )}

      <div className="flex gap-1.5">
        <input type="text" value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addGoogle(); } }}
          placeholder="Add Google Font (e.g. Playfair Display)"
          className="hina-glass-subtle min-w-0 flex-1 rounded-xl px-2.5 py-1.5 text-xs outline-none" />
        <button type="button" onClick={addGoogle} className="hina-chip shrink-0 rounded-xl px-3 py-1.5 text-xs">Add</button>
      </div>

      <div className="flex items-center gap-2">
        <input ref={fileRef} type="file" accept=".woff2,.woff,.ttf,.otf" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
        <button type="button" onClick={() => fileRef.current?.click()} className="hina-chip rounded-xl px-3 py-1.5 text-xs opacity-85 hover:opacity-100">Upload .woff2 / .ttf / .otf</button>
        {err && <span className="text-[11px] text-rose-400">{err}</span>}
      </div>

      <div className="hina-glass-subtle rounded-xl p-2.5 opacity-90" style={{ fontFamily: s.family, fontSize: `${s.size}px`, lineHeight: s.lineHeight }}>
        The moonlight drifted softly — preview at {s.size}px.
      </div>
    </div>
  );
}
