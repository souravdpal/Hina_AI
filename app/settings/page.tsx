"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft, Check, Eye, EyeOff, FolderOpen, GitBranch, Globe, KeyRound,
  Mic, Save, Search, Sliders, Sparkles, Type, X,
} from "lucide-react";
import { HinaLogo } from "@/components/brand/HinaLogo";
import { FontSettingsPanel } from "@/components/chat/FontSettingsPanel";
import { GithubSettingsPanel } from "@/components/chat/GithubSettingsPanel";
import { getSettings, saveSetting } from "@/components/chat/settingsApi";
import { DEFAULT_CHAT_SETTINGS, normalizeChatSettings, type ChatSettings } from "@/components/chat/types";
import { applyFontSettings, loadFontSettings } from "@/lib/font-settings";

const SECTIONS = [
  { id: "all", label: "All Settings", icon: Sliders, keywords: "all api model rp host pc sandbox search voice font github" },
  { id: "ai", label: "API & Models", icon: KeyRound, keywords: "api key endpoint url openai openrouter groq ollama model decision router temperature tokens" },
  { id: "rp", label: "RP & Persona", icon: Sparkles, keywords: "rp roleplay persona system prompt model" },
  { id: "workspace", label: "Host PC & Sandbox", icon: FolderOpen, keywords: "host pc readonly folders paths downloads sandbox network permission rounds verify player storage" },
  { id: "search", label: "Search & Images", icon: Globe, keywords: "search ddgs custom api key image model max results" },
  { id: "voice", label: "Voice & Speech", icon: Mic, keywords: "voice speech tts kokoro freellm browser whisper transcription auto speak" },
  { id: "fonts", label: "Typography", icon: Type, keywords: "font typography size line height google upload" },
  { id: "github", label: "GitHub App", icon: GitBranch, keywords: "github git token pat co-author" },
] as const;

const PRESETS = [
  { label: "OpenAI", url: "https://api.openai.com/v1/chat/completions", model: "gpt-4o-mini" },
  { label: "OpenRouter", url: "https://openrouter.ai/api/v1/chat/completions", model: "openai/gpt-4o-mini" },
  { label: "Groq", url: "https://api.groq.com/openai/v1/chat/completions", model: "llama-3.3-70b-versatile" },
  { label: "Ollama", url: "http://localhost:11434/v1/chat/completions", model: "llama3.2" },
];

const inputCls =
  "w-full rounded-xl border border-white/10 bg-[#0b0b12] px-3 py-2 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-violet-400/60 [&:-webkit-autofill]:shadow-[0_0_0_1000px_#0b0b12_inset] [&:-webkit-autofill]:[-webkit-text-fill-color:#ffffff]";
const labelCls = "mb-1 block text-[11px] font-medium text-zinc-400";
const cardCls = "rounded-2xl border border-white/10 bg-white/[0.03] p-5 backdrop-blur-md space-y-4";

export default function SettingsPage() {
  const [settings, setSettings] = useState<ChatSettings>(DEFAULT_CHAT_SETTINGS);
  const [pathsText, setPathsText] = useState("");
  const [tab, setTab] = useState("all");
  const [query, setQuery] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState("");

  useEffect(() => {
    applyFontSettings(loadFontSettings());
    const h = window.location.hash.replace("#", "").trim().toLowerCase();
    if (SECTIONS.some((s) => s.id === h)) setTab(h);
    getSettings()
      .then((res) => {
        const next = normalizeChatSettings((res as { settings?: ChatSettings })?.settings ?? (res as unknown as ChatSettings));
        setSettings(next);
        setPathsText((next.hostReadonlyPaths ?? []).join("\n"));
      })
      .catch(() => {});
  }, []);

  const update = <K extends keyof ChatSettings>(key: K, val: ChatSettings[K]) => {
    setSettings((prev) => ({ ...prev, [key]: val }));
    setDirty(true);
    setSavedMsg("");
  };

  const handleSave = async () => {
    setSaving(true);
    setSavedMsg("");
    try {
      const next: ChatSettings = {
        ...settings,
        hostReadonlyPaths: pathsText.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 10),
      };
      const res = await saveSetting(next);
      setSettings(normalizeChatSettings((res as { settings?: ChatSettings })?.settings ?? next));
      setDirty(false);
      setSavedMsg("Settings saved");
      setTimeout(() => setSavedMsg(""), 2500);
    } catch {
      setSavedMsg("Save failed");
    } finally {
      setSaving(false);
    }
  };

  const q = query.trim().toLowerCase();
  const visible = useMemo(() => {
    if (!q) return SECTIONS;
    return SECTIONS.filter((s) => s.id === "all" || s.label.toLowerCase().includes(q) || s.keywords.includes(q));
  }, [q]);
  const show = (id: string) => (q ? visible.some((s) => s.id === id) : tab === "all" || tab === id);

  return (
    <div className="min-h-screen bg-[#07070c] text-zinc-100 pb-24">
      <header className="sticky top-0 z-20 border-b border-white/10 bg-[#0b0b12]/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <Link href="/" className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-zinc-300 transition hover:bg-white/10">
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Chat
            </Link>
            <div className="flex items-center gap-2.5 pl-1">
              <HinaLogo size={42} className="h-10 w-10" />
              <div>
                <h1 className="text-base font-semibold leading-tight text-white">Settings</h1>
                <p className="text-[11px] text-zinc-400">Models, Host PC, search, voice, fonts & tokens</p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search settings..."
                className="w-full rounded-xl border border-white/10 bg-black/40 py-2 pl-9 pr-8 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-violet-400/60"
              />
              {query && (
                <button type="button" onClick={() => setQuery("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-violet-500 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-violet-400 disabled:opacity-50"
            >
              {savedMsg === "Settings saved" ? <Check className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
              {saving ? "Saving..." : savedMsg || "Save"}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl grid-cols-1 gap-6 px-5 py-6 md:grid-cols-[220px_1fr]">
        <aside className="flex gap-1.5 overflow-x-auto pb-2 md:flex-col md:overflow-visible md:pb-0">
          {SECTIONS.map((s) => {
            const Icon = s.icon;
            const active = tab === s.id && !q;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setQuery("");
                  setTab(s.id);
                  if (typeof window !== "undefined") window.history.replaceState(null, "", s.id === "all" ? "/settings" : `/settings#${s.id}`);
                }}
                className={`flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium transition ${
                  active ? "bg-violet-500/20 text-white ring-1 ring-violet-400/40" : "text-zinc-400 hover:bg-white/5 hover:text-zinc-100"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" /> {s.label}
              </button>
            );
          })}
        </aside>

        <section className="space-y-5">
          {show("ai") && (
            <div className={cardCls}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-white">API & Models</h2>
                  <p className="text-[11px] text-zinc-400">Primary chat completion endpoint, credentials, and optional decision router.</p>
                </div>
                <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-medium ${settings.apiKey ? "border-emerald-400/35 bg-emerald-500/15 text-emerald-200" : "border-amber-400/35 bg-amber-500/15 text-amber-200"}`}>
                  {settings.apiKey ? "Key configured" : "Key missing"}
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className={labelCls}>API Key</label>
                  <div className="relative">
                    <input
                      type={showKey ? "text" : "password"}
                      autoComplete="new-password"
                      className={`${inputCls} pr-10`}
                      value={settings.apiKey}
                      onChange={(e) => update("apiKey", e.target.value)}
                      placeholder="sk-..."
                    />
                    <button type="button" onClick={() => setShowKey((v) => !v)} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white">
                      {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>

                <div className="sm:col-span-2">
                  <label className={labelCls}>Completion URL</label>
                  <input className={inputCls} value={settings.completionUrl} onChange={(e) => update("completionUrl", e.target.value)} placeholder="https://api.openai.com/v1/chat/completions" />
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {PRESETS.map((p) => (
                      <button key={p.label} type="button" onClick={() => { update("completionUrl", p.url); update("model", p.model); }} className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[10px] font-medium text-zinc-300 hover:bg-white/10 hover:text-white">
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className={labelCls}>Completion Model</label>
                  <input className={inputCls} value={settings.model} onChange={(e) => update("model", e.target.value)} placeholder="gpt-4o-mini" />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className={labelCls}>Temperature</label>
                    <input type="number" step="0.1" min="0" max="2" className={inputCls} value={settings.temperature} onChange={(e) => update("temperature", Number(e.target.value))} />
                  </div>
                  <div>
                    <label className={labelCls}>Max Tokens</label>
                    <input type="number" step="256" min="256" className={inputCls} value={settings.maxTokens} onChange={(e) => update("maxTokens", Number(e.target.value))} />
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-amber-400/20 bg-amber-400/[0.04] p-4 space-y-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-200">Decision Model (Optional)</p>
                <div className="grid gap-2.5 sm:grid-cols-3">
                  <input className={inputCls} value={settings.decisionApiUrl ?? ""} onChange={(e) => update("decisionApiUrl", e.target.value)} placeholder="Decision endpoint URL" />
                  <input type="password" autoComplete="new-password" className={inputCls} value={settings.decisionApiKey ?? ""} onChange={(e) => update("decisionApiKey", e.target.value)} placeholder="Decision API key" />
                  <input className={inputCls} value={settings.decisionModel ?? ""} onChange={(e) => update("decisionModel", e.target.value)} placeholder="Model (e.g. auto)" />
                </div>
              </div>
            </div>
          )}

          {show("workspace") && (
            <div className={cardCls}>
              <div>
                <h2 className="text-sm font-semibold text-white">Host PC & Sandbox</h2>
                <p className="text-[11px] text-zinc-400">Read-only host folders, sandbox network access, and tool execution defaults.</p>
              </div>
              <div>
                <label className={labelCls}>Read-only host paths (one folder per line)</label>
                <textarea rows={3} className={`${inputCls} font-mono`} value={pathsText} onChange={(e) => { setPathsText(e.target.value); setDirty(true); }} placeholder={"/home/you\n/home/you/Downloads"} />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>Player storage path</label>
                  <input className={inputCls} value={settings.playerStoragePath ?? ""} onChange={(e) => update("playerStoragePath", e.target.value)} placeholder="/home/you/Videos" />
                </div>
                <div>
                  <label className={labelCls}>Sandbox network policy</label>
                  <select className={inputCls} value={settings.sandboxNetworkPolicy ?? "allow"} onChange={(e) => update("sandboxNetworkPolicy", e.target.value as ChatSettings["sandboxNetworkPolicy"])}>
                    <option value="allow">Allow</option>
                    <option value="ask">Ask</option>
                    <option value="off">Off</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Permission mode</label>
                  <select className={inputCls} value={settings.permissionMode ?? "ask"} onChange={(e) => update("permissionMode", e.target.value as ChatSettings["permissionMode"])}>
                    <option value="ask">Ask before modifying</option>
                    <option value="allow">Auto-allow workspace actions</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Max tool rounds (8–24)</label>
                  <input type="number" min="8" max="24" className={inputCls} value={settings.maxToolRounds ?? 16} onChange={(e) => update("maxToolRounds", Number(e.target.value))} />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-zinc-300">
                <input type="checkbox" checked={settings.autoVerifyCode !== false} onChange={(e) => update("autoVerifyCode", e.target.checked)} className="rounded accent-violet-500" />
                Auto-verify generated code when possible
              </label>
            </div>
          )}

          {show("rp") && (
            <div className={cardCls}>
              <div>
                <h2 className="text-sm font-semibold text-white">RP & Persona</h2>
                <p className="text-[11px] text-zinc-400">Dedicated roleplay endpoint and custom system instructions.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className={labelCls}>RP Completion URL</label>
                  <input className={inputCls} value={settings.rpCompletionUrl} onChange={(e) => update("rpCompletionUrl", e.target.value)} />
                </div>
                <div>
                  <label className={labelCls}>RP API Key</label>
                  <input type="password" autoComplete="new-password" className={inputCls} value={settings.rpApiKey} onChange={(e) => update("rpApiKey", e.target.value)} placeholder="Leave blank to reuse main key" />
                </div>
                <div>
                  <label className={labelCls}>RP Model</label>
                  <input className={inputCls} value={settings.rpModel} onChange={(e) => update("rpModel", e.target.value)} />
                </div>
              </div>
              <div>
                <label className={labelCls}>Persona Prompt</label>
                <textarea rows={3} className={inputCls} value={settings.personaPrompt} onChange={(e) => update("personaPrompt", e.target.value)} placeholder="Custom tone and identity instructions..." />
              </div>
              <div>
                <label className={labelCls}>System Prompt</label>
                <textarea rows={3} className={inputCls} value={settings.systemPrompt} onChange={(e) => update("systemPrompt", e.target.value)} placeholder="Extra coding or assistant instructions..." />
              </div>
            </div>
          )}

          {show("search") && (
            <div className={cardCls}>
              <div>
                <h2 className="text-sm font-semibold text-white">Search & Images</h2>
                <p className="text-[11px] text-zinc-400">Web search provider and optional image generation endpoint.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>Search provider</label>
                  <select className={inputCls} value={settings.searchProvider} onChange={(e) => update("searchProvider", e.target.value as ChatSettings["searchProvider"])}>
                    <option value="ddgs">DuckDuckGo (built-in)</option>
                    <option value="custom">Custom search endpoint</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Max results (1–10)</label>
                  <input type="number" min="1" max="10" className={inputCls} value={settings.searchMaxResults} onChange={(e) => update("searchMaxResults", Number(e.target.value))} />
                </div>
                <input className={inputCls} value={settings.searchApiUrl} onChange={(e) => update("searchApiUrl", e.target.value)} placeholder="Custom search API URL" />
                <input type="password" autoComplete="new-password" className={inputCls} value={settings.searchApiKey} onChange={(e) => update("searchApiKey", e.target.value)} placeholder="Custom search API key" />
                <input className={inputCls} value={settings.imageApiUrl} onChange={(e) => update("imageApiUrl", e.target.value)} placeholder="Image API URL" />
                <input className={inputCls} value={settings.imageModel} onChange={(e) => update("imageModel", e.target.value)} placeholder="Image model (gpt-image-1)" />
              </div>
            </div>
          )}

          {show("voice") && (
            <div className={cardCls}>
              <div>
                <h2 className="text-sm font-semibold text-white">Voice & Speech</h2>
                <p className="text-[11px] text-zinc-400">Text-to-speech playback and Whisper transcription endpoints.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className={labelCls}>Speech provider</label>
                  <select className={inputCls} value={settings.speechProvider} onChange={(e) => update("speechProvider", e.target.value as ChatSettings["speechProvider"])}>
                    <option value="freellm">FreeLLM</option>
                    <option value="kokoro">Kokoro</option>
                    <option value="browser">Browser</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Voice</label>
                  <input className={inputCls} value={settings.speechVoice} onChange={(e) => update("speechVoice", e.target.value)} />
                </div>
                <div>
                  <label className={labelCls}>Quality</label>
                  <select className={inputCls} value={settings.speechQuality} onChange={(e) => update("speechQuality", e.target.value as ChatSettings["speechQuality"])}>
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                </div>
                <input className={`${inputCls} sm:col-span-2`} value={settings.speechApiUrl} onChange={(e) => update("speechApiUrl", e.target.value)} placeholder="Speech API URL" />
                <input className={inputCls} value={settings.speechModel} onChange={(e) => update("speechModel", e.target.value)} placeholder="tts-1" />
                <input className={`${inputCls} sm:col-span-2`} value={settings.transcriptionApiUrl} onChange={(e) => update("transcriptionApiUrl", e.target.value)} placeholder="Transcription API URL" />
                <input className={inputCls} value={settings.transcriptionModel} onChange={(e) => update("transcriptionModel", e.target.value)} placeholder="whisper-1" />
              </div>
              <label className="flex items-center gap-2 text-xs text-zinc-300">
                <input type="checkbox" checked={settings.autoSpeak} onChange={(e) => update("autoSpeak", e.target.checked)} className="rounded accent-violet-500" />
                Auto-speak replies
              </label>
            </div>
          )}

          {show("fonts") && (
            <div className={cardCls}>
              <FontSettingsPanel />
            </div>
          )}

          {show("github") && (
            <div className={cardCls}>
              <GithubSettingsPanel />
            </div>
          )}

          {q && visible.length <= 1 && (
            <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-8 text-center text-xs text-zinc-400">
              No settings matched <span className="text-white">&ldquo;{query}&rdquo;</span>.
            </div>
          )}
        </section>
      </main>

      {dirty && (
        <div className="fixed bottom-4 left-1/2 z-30 flex -translate-x-1/2 items-center gap-3 rounded-2xl border border-violet-400/40 bg-[#0d0d16]/95 px-4 py-2.5 shadow-2xl backdrop-blur-xl">
          <span className="text-xs text-zinc-200">You have unsaved changes</span>
          <button type="button" onClick={handleSave} disabled={saving} className="rounded-xl bg-violet-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-400 disabled:opacity-50">
            {saving ? "Saving..." : "Save changes"}
          </button>
        </div>
      )}
    </div>
  );
}
