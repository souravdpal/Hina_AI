"use client";
import { FontSettingsPanel } from "./FontSettingsPanel";
import { GithubSettingsPanel } from "./GithubSettingsPanel";

import React, { useEffect, useState } from "react";
import {
  AudioLines,
  Globe2,
  Image as ImageIcon,
  AlertCircle,
  Check,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Loader2,
  RotateCcw,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { getSettings, SaveSettingResult } from "./settingsApi";
import {
  ChatSettings,
  DEFAULT_CHAT_SETTINGS,
  normalizeChatSettings,
} from "./types";

const COMPLETION_PRESETS = [
  {
    label: "OpenAI",
    url: "https://api.openai.com/v1/chat/completions",
    model: "gpt-4o-mini",
  },
  {
    label: "OpenRouter",
    url: "https://openrouter.ai/api/v1/chat/completions",
    model: "openai/gpt-4o-mini",
  },
  {
    label: "Groq",
    url: "https://api.groq.com/openai/v1/chat/completions",
    model: "llama-3.3-70b-versatile",
  },
  {
    label: "Ollama (Local)",
    url: "http://localhost:11434/v1/chat/completions",
    model: "llama3.2",
  },
];

interface SettingsModalProps {
  initialSettings: ChatSettings;
  onSave: (next: ChatSettings) => Promise<SaveSettingResult>;
  onClose: () => void;
}

export function SettingsModal({
  initialSettings,
  onSave,
  onClose,
}: SettingsModalProps) {
  const [draft, setDraft] = useState<ChatSettings>(initialSettings);
  const [showKey, setShowKey] = useState(false);
  const [isLoadingSettings, setIsLoadingSettings] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [clearingVision, setClearingVision] = useState(false);
  const [visionClearedNote, setVisionClearedNote] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState(false);

  // Fetch latest settings via getSettings() when modal opens
  useEffect(() => {
    let active = true;
    getSettings()
      .then((res) => {
        if (!active) return;
        if (res?.ok) {
          const payload = res.settings ?? res;
          setDraft(normalizeChatSettings(payload));
        } else if (res?.error) {
          setErrorMessage(res.error);
        }
      })
      .catch((err) => {
        if (!active) return;
        setErrorMessage(
          err instanceof Error ? err.message : "Failed to fetch settings."
        );
      })
      .finally(() => {
        if (active) setIsLoadingSettings(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSaving) onClose();
    };
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [onClose, isSaving]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    setErrorMessage(null);
    setIsSaving(true);

    const payload: ChatSettings = {
      ...draft,
      apiKey: draft.apiKey.trim(),
      completionUrl:
        draft.completionUrl.trim() || DEFAULT_CHAT_SETTINGS.completionUrl,
      model: draft.model.trim() || DEFAULT_CHAT_SETTINGS.model,
    };

    try {
      const result = await onSave(payload);
      if (result?.ok) {
        if (result.settings) setDraft(normalizeChatSettings(result.settings));
        setSavedToast(true);
        setTimeout(() => {
          setSavedToast(false);
          onClose();
        }, 450);
      } else {
        setErrorMessage(result?.error || "Could not save settings.");
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to save settings."
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleReset = () => {
    setErrorMessage(null);
    setDraft(DEFAULT_CHAT_SETTINGS);
  };

  const hasApiKey = draft.apiKey.trim().length > 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      {/* Backdrop */}
      <div
        onClick={() => {
          if (!isSaving) onClose();
        }}
        aria-hidden="true"
        className="fixed inset-0 bg-black/50 backdrop-blur-xs"
      />

      {/* Modal panel */}
      <div className="relative z-10 flex w-full max-w-lg flex-col rounded-t-2xl sm:rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-2xl max-h-[90dvh] overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200/80 dark:border-zinc-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200">
              <Settings className="h-4 w-4" />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h2
                  id="settings-modal-title"
                  className="text-base font-semibold text-zinc-900 dark:text-zinc-100 leading-none"
                >
                  Settings
                </h2>
                {isLoadingSettings && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />
                )}
              </div>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                Configure API key &amp; chat completion endpoint
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            aria-label="Close settings"
            className="rounded-xl p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 disabled:opacity-50 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Form body */}
        <form
          onSubmit={handleSubmit}
          aria-busy={isLoadingSettings || isSaving}
          className="flex-1 overflow-y-auto px-5 py-4 space-y-5 chat-scroll"
        >
          {errorMessage && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-200 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          <fieldset disabled={isLoadingSettings || isSaving} className="contents">

          {/* API Key */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label
                htmlFor="settings-api-key"
                className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-600 dark:text-zinc-300"
              >
                <KeyRound className="h-3.5 w-3.5 text-indigo-500" />
                API Key
              </label>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  hasApiKey
                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                    : "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400"
                }`}
              >
                <ShieldCheck className="h-3 w-3" />
                {hasApiKey ? "Key added" : "Not set"}
              </span>
            </div>

            <div className="relative">
              <input
                id="settings-api-key"
                name="hina-model-api-key"
                type={showKey ? "text" : "password"}
                value={draft.apiKey}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, apiKey: e.target.value }))
                }
                placeholder="sk-..."
                autoComplete="new-password"
                data-1p-ignore="true"
                data-lpignore="true"
                data-bwignore="true"
                spellCheck={false}
                className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3.5 py-2.5 pr-10 text-sm font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
              />
              <button
                type="button"
                onClick={() => setShowKey((prev) => !prev)}
                aria-label={showKey ? "Hide API key" : "Show API key"}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-zinc-400 hover:bg-zinc-200/70 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 transition-colors"
              >
                {showKey ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          {/* Completion Endpoint + Presets */}
          <div className="space-y-2.5">
            <label
              htmlFor="settings-completion-url"
              className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-600 dark:text-zinc-300"
            >
              <Link2 className="h-3.5 w-3.5 text-indigo-500" />
              Base URL
            </label>

            <input
              id="settings-completion-url"
              type="url"
              value={draft.completionUrl}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, completionUrl: e.target.value }))
              }
              placeholder="https://api.openai.com/v1/chat/completions"
              className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3.5 py-2.5 text-sm font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
            />

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-zinc-400 dark:text-zinc-500 mr-0.5">
                Presets:
              </span>
              {COMPLETION_PRESETS.map((preset) => {
                const isSelected = draft.completionUrl === preset.url;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        completionUrl: preset.url,
                        model: preset.model,
                      }))
                    }
                    className={`rounded-lg px-2 py-1 text-[11px] font-medium border transition-colors ${
                      isSelected
                        ? "border-indigo-400 bg-indigo-50 text-indigo-700 dark:border-indigo-500/50 dark:bg-indigo-500/15 dark:text-indigo-300"
                        : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Completion Model */}
          <div className="space-y-2">
            <label
              htmlFor="settings-model"
              className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-600 dark:text-zinc-300"
            >
              <Cpu className="h-3.5 w-3.5 text-indigo-500" />
              Completion Model
            </label>
            <input
              id="settings-model"
              type="text"
              value={draft.model}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, model: e.target.value }))
              }
              placeholder="gpt-4o-mini"
              className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3.5 py-2.5 text-sm font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
            />
          </div>

          <section className="space-y-3 rounded-xl border border-amber-200/80 bg-amber-50/40 p-4 dark:border-amber-500/20 dark:bg-amber-950/10">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-700 dark:text-zinc-200">
              <Cpu className="h-4 w-4 text-amber-500" /> Decision model (optional)
            </div>
            <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              Optional fast OpenAI-compatible router model that decides which tools, visuals, charts, and shell capabilities Dione should use on each turn—no hardcoded triggers. Leave blank to let the main model choose tools directly.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Decision endpoint
                <input
                  type="url"
                  value={draft.decisionApiUrl ?? ""}
                  onChange={(e) => setDraft((p) => ({ ...p, decisionApiUrl: e.target.value }))}
                  placeholder="https://api.openai.com/v1/chat/completions"
                  className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-mono dark:border-zinc-700 dark:bg-zinc-900"
                />
              </label>
              <label className="space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Decision model
                <input
                  type="text"
                  value={draft.decisionModel ?? ""}
                  onChange={(e) => setDraft((p) => ({ ...p, decisionModel: e.target.value }))}
                  placeholder="gpt-4o-mini"
                  className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm font-mono dark:border-zinc-700 dark:bg-zinc-900"
                />
              </label>
            </div>
            <label className="block space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Decision API key (optional; defaults to main API key)
              <input
                type="password"
                autoComplete="off"
                value={draft.decisionApiKey ?? ""}
                onChange={(e) => setDraft((p) => ({ ...p, decisionApiKey: e.target.value }))}
                placeholder="sk-..."
                className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm font-mono dark:border-zinc-700 dark:bg-zinc-900"
              />
            </label>
          </section>

          <section className="space-y-3 rounded-xl border border-sky-200/80 bg-sky-50/40 p-4 dark:border-sky-500/20 dark:bg-sky-950/10">
            <div className="text-xs font-semibold uppercase tracking-wider text-zinc-700 dark:text-zinc-200">Sandbox &amp; agent</div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Network access
                <select value={draft.sandboxNetworkPolicy} onChange={(e) => setDraft((p) => ({ ...p, sandboxNetworkPolicy: e.target.value as ChatSettings["sandboxNetworkPolicy"] }))} className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900">
                  <option value="off">Off</option><option value="ask">Ask for approval</option><option value="allow">Allow</option>
                </select>
              </label>
              <label className="space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Maximum tool rounds
                <input type="number" min={8} max={24} value={draft.maxToolRounds} onChange={(e) => setDraft((p) => ({ ...p, maxToolRounds: Number(e.target.value) }))} className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900" />
              </label>
            </div>
            <label className="block space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Read-only host folders (one absolute path per line)
              <textarea rows={3} value={draft.hostReadonlyPaths.join("\n")} onChange={(e) => setDraft((p) => ({ ...p, hostReadonlyPaths: e.target.value.split("\n").map((line) => line.trim()).filter(Boolean) }))} placeholder="/home/you/Documents/project" className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-mono dark:border-zinc-700 dark:bg-zinc-900" />
            </label>
            <label className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300"><input type="checkbox" checked={draft.autoVerifyCode} onChange={(e) => setDraft((p) => ({ ...p, autoVerifyCode: e.target.checked }))} /> Ask Dione to verify generated code before exporting</label>
            <label className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">Permission prompts
              <select value={draft.permissionMode} onChange={(e) => setDraft((p) => ({ ...p, permissionMode: e.target.value as ChatSettings["permissionMode"] }))} className="rounded-lg border border-zinc-200 bg-white px-2 py-1.5 dark:border-zinc-700 dark:bg-zinc-900"><option value="ask">Ask</option><option value="allow">Allow configured actions</option></select>
            </label>
            <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">Add an absolute folder path here and save. When a task needs it, approve Dione’s read request; the folder appears inside her sandbox as <code>/host/path-1</code>, <code>/host/path-2</code>, and so on. Dione can read those folders but cannot change them. To edit a file, she copies it into this chat’s workspace first, then gives you the finished copy.</p>
          </section>

          <section className="space-y-4 rounded-xl border border-violet-200/80 dark:border-violet-500/20 bg-violet-50/50 dark:bg-violet-950/10 p-4">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-700 dark:text-zinc-200">
              <AudioLines className="h-4 w-4 text-violet-500" /> Voice and speech
            </div>
            <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">Use an OpenAI-compatible FreeLLM speech endpoint, a local Kokoro ONNX server, or your device’s built-in voice.</p>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Speech engine
                <select value={draft.speechProvider} onChange={(e) => setDraft((p) => ({ ...p, speechProvider: e.target.value as ChatSettings["speechProvider"], ...(e.target.value === "kokoro" && p.speechApiUrl === DEFAULT_CHAT_SETTINGS.speechApiUrl ? { speechApiUrl: "http://127.0.0.1:8880/v1/audio/speech", speechModel: "kokoro", speechVoice: "af_heart" } : {}) }))} className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm">
                  <option value="freellm">FreeLLM / compatible API</option><option value="kokoro">Local Kokoro ONNX</option><option value="browser">Device voice (free)</option>
                </select>
              </label>
              <label className="space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Dione voice
                <input value={draft.speechVoice} onChange={(e) => setDraft((p) => ({ ...p, speechVoice: e.target.value }))} placeholder={draft.speechProvider === "kokoro" ? "af_heart" : "nova"} className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm" />
              </label>
            </div>

            {draft.speechProvider !== "browser" && <>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Speech endpoint
                  <input type="url" value={draft.speechApiUrl} onChange={(e) => setDraft((p) => ({ ...p, speechApiUrl: e.target.value }))} placeholder="https://…/v1/audio/speech" className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-xs font-mono" />
                </label>
                <label className="space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Speech model
                  <input value={draft.speechModel} onChange={(e) => setDraft((p) => ({ ...p, speechModel: e.target.value }))} placeholder="tts-1" className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm font-mono" />
                </label>
              </div>
              <label className="block space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Speech API key (optional for local Kokoro)
                <input type="password" autoComplete="off" value={draft.speechApiKey} onChange={(e) => setDraft((p) => ({ ...p, speechApiKey: e.target.value }))} placeholder="API key" className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm font-mono" />
              </label>
            </>}

            {draft.speechProvider === "kokoro" && <div className="space-y-2">
              <div className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Local Kokoro quality and device profile</div>
              <div className="grid grid-cols-3 gap-2">
                {([{ id: "high", title: "High", note: "High-end device" }, { id: "medium", title: "Medium", note: "Balanced" }, { id: "low", title: "Low", note: "Lower usage" }] as const).map((profile) => <button key={profile.id} type="button" onClick={() => setDraft((p) => ({ ...p, speechQuality: profile.id }))} className={`rounded-lg border px-2 py-2 text-left ${draft.speechQuality === profile.id ? "border-violet-500 bg-violet-100 dark:bg-violet-500/15" : "border-zinc-200 dark:border-zinc-700"}`}><span className="block text-xs font-semibold">{profile.title}</span><span className="text-[10px] text-zinc-500">{profile.note}</span></button>)}
              </div>
              <p className="text-[11px] text-zinc-500">These profiles adjust speech rate. The local ONNX server controls model quality and CPU/GPU use.</p>
            </div>}

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Transcription endpoint
                <input type="url" value={draft.transcriptionApiUrl} onChange={(e) => setDraft((p) => ({ ...p, transcriptionApiUrl: e.target.value }))} className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-xs font-mono" />
              </label>
              <label className="space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Transcription model
                <input value={draft.transcriptionModel} onChange={(e) => setDraft((p) => ({ ...p, transcriptionModel: e.target.value }))} className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm font-mono" />
              </label>
            </div>
            <label className="block space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Transcription API key
              <input type="password" autoComplete="off" value={draft.transcriptionApiKey} onChange={(e) => setDraft((p) => ({ ...p, transcriptionApiKey: e.target.value }))} placeholder="Can reuse your speech provider key" className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm font-mono" />
            </label>
            <label className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300"><input type="checkbox" checked={draft.autoSpeak} onChange={(e) => setDraft((p) => ({ ...p, autoSpeak: e.target.checked }))} className="accent-violet-600" />Read Dione’s new chat replies aloud</label>
            <label className="block space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Voice storage folder
              <div className="flex items-center gap-2"><span className="shrink-0 rounded-lg border border-zinc-200 bg-zinc-100 px-2.5 py-2 text-xs text-zinc-500 dark:border-zinc-700 dark:bg-zinc-800">data/</span><input value={draft.voiceStorePath} onChange={(e) => setDraft((p) => ({ ...p, voiceStorePath: e.target.value }))} placeholder="voices" className="min-w-0 flex-1 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm font-mono dark:border-zinc-700 dark:bg-zinc-900" /></div>
              <span className="block text-[11px] font-normal text-zinc-500 dark:text-zinc-400">Generated MP3s and text-to-voice mappings are reused here. Enter a folder relative to data/; default is data/voices.</span>
            </label>
          </section>

          <section className="space-y-3 rounded-xl border border-sky-200/80 bg-sky-50/40 p-4 dark:border-sky-500/20 dark:bg-sky-950/10">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-700 dark:text-zinc-200">
              <Settings className="h-4 w-4 text-sky-500" /> Local video player
            </div>
            <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              Choose where Dione temporarily caches video streams. Set this once; the player uses it automatically and removes a video’s cache when playback is closed.
            </p>
            <label htmlFor="settings-player-storage-path" className="block space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Absolute cache folder
              <input
                id="settings-player-storage-path"
                type="text"
                value={draft.playerStoragePath}
                onChange={(e) => setDraft((p) => ({ ...p, playerStoragePath: e.target.value }))}
                placeholder="/home/your-name/Videos/HinaCache"
                autoComplete="off"
                spellCheck={false}
                className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm font-mono dark:border-zinc-700 dark:bg-zinc-900"
              />
              <span className="block text-[11px] font-normal text-zinc-500 dark:text-zinc-400">
                Use an absolute writable folder outside the app’s data directory. Leave blank to disable local video playback.
              </span>
            </label>
          </section>

          <section className="space-y-3 rounded-xl border border-violet-200/80 bg-violet-50/40 p-4 dark:border-violet-500/20 dark:bg-violet-950/10">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-700 dark:text-zinc-200"><ImageIcon className="h-4 w-4 text-violet-500"/>Image creation</div>
            <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">Use an OpenAI-compatible image generation API. The Skills Playground and future image tools use this connection.</p>
            <label className="block space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Image endpoint
              <input type="url" value={draft.imageApiUrl} onChange={(e) => setDraft((p) => ({ ...p, imageApiUrl: e.target.value }))} placeholder="https://api.openai.com/v1/images/generations" className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-mono dark:border-zinc-700 dark:bg-zinc-900" />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Image API key
                <input type="password" autoComplete="new-password" value={draft.imageApiKey} onChange={(e) => setDraft((p) => ({ ...p, imageApiKey: e.target.value }))} placeholder="Image provider API key" className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm font-mono dark:border-zinc-700 dark:bg-zinc-900" />
              </label>
              <label className="block space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Image model
                <input value={draft.imageModel} onChange={(e) => setDraft((p) => ({ ...p, imageModel: e.target.value }))} placeholder="gpt-image-1" className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm font-mono dark:border-zinc-700 dark:bg-zinc-900" />
              </label>
            </div>
          </section>

          <section className="space-y-3 rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-4 dark:border-emerald-500/20 dark:bg-emerald-950/10">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-700 dark:text-zinc-200"><Globe2 className="h-4 w-4 text-emerald-500"/>Web and image search</div>
            <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">Web and image searches use your DDG skill by default. You can point search to another compatible endpoint here.</p>
            <label className="block space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Search provider
              <select value={draft.searchProvider} onChange={(e) => setDraft((p) => ({ ...p, searchProvider: e.target.value as ChatSettings["searchProvider"] }))} className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900">
                <option value="ddgs">DDG skill (default)</option><option value="custom">Custom search endpoint</option>
              </select>
            </label>
            {draft.searchProvider === "custom" && <label className="block space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Search endpoint
              <input type="url" value={draft.searchApiUrl} onChange={(e) => setDraft((p) => ({ ...p, searchApiUrl: e.target.value }))} placeholder="https://…/v1/search" className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-mono dark:border-zinc-700 dark:bg-zinc-900" />
            </label>}
            {draft.searchProvider === "custom" && <label className="block space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Search API key (optional; defaults to your main API key)
              <input type="password" autoComplete="off" value={draft.searchApiKey} onChange={(e) => setDraft((p) => ({ ...p, searchApiKey: e.target.value }))} placeholder="Search provider API key" className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm font-mono dark:border-zinc-700 dark:bg-zinc-900" />
            </label>}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Maximum results
                <select value={draft.searchMaxResults} onChange={(e) => setDraft((p) => ({ ...p, searchMaxResults: Number(e.target.value) }))} className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900">
                  {[3, 5, 6, 8, 10].map((count) => <option key={count} value={count}>{count}</option>)}
                </select>
              </label>
              <p className="self-end text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">Dione Vision automatically uses Wikimedia Commons, DDG, plus Bing, Google, Unsplash, or Pexels when configured via environment variables.</p>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                disabled={clearingVision}
                onClick={async () => {
                  setClearingVision(true);
                  setVisionClearedNote("");
                  try {
                    const res = await fetch("/api/vision/history", { method: "DELETE" });
                    setVisionClearedNote(res.ok ? "Image search history cleared." : "Could not clear history.");
                  } catch {
                    setVisionClearedNote("Could not clear history.");
                  } finally {
                    setClearingVision(false);
                  }
                }}
                className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-zinc-600 transition hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                {clearingVision ? "Clearing…" : "Clear image search history"}
              </button>
              {visionClearedNote && <span className="text-[11px] text-emerald-600 dark:text-emerald-400">{visionClearedNote}</span>}
            </div>
          </section>

          {/* Completion Tuning: Temperature + Max Tokens */}
          <div className="rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/60 p-3.5 space-y-3.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-600 dark:text-zinc-300">
              <SlidersHorizontal className="h-3.5 w-3.5 text-indigo-500" />
              Completion Parameters
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label
                    htmlFor="settings-temp"
                    className="font-medium text-zinc-700 dark:text-zinc-300"
                  >
                    Temperature
                  </label>
                  <span className="font-mono text-zinc-500 dark:text-zinc-400">
                    {draft.temperature.toFixed(1)}
                  </span>
                </div>
                <input
                  id="settings-temp"
                  type="range"
                  min={0}
                  max={2}
                  step={0.1}
                  value={draft.temperature}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      temperature: parseFloat(e.target.value),
                    }))
                  }
                  className="w-full accent-indigo-600"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="settings-max-tokens"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                >
                  Max Tokens
                </label>
                <input
                  id="settings-max-tokens"
                  type="number"
                  min={64}
                  max={128000}
                  step={64}
                  value={draft.maxTokens}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      maxTokens: Math.max(64, Number(e.target.value) || 2048),
                    }))
                  }
                  className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-sm font-mono text-zinc-900 dark:text-zinc-100 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="settings-system-prompt"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                System Instruction (optional)
              </label>
              <textarea
                id="settings-system-prompt"
                rows={2}
                value={draft.systemPrompt}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    systemPrompt: e.target.value,
                  }))
                }
                placeholder="Add global instructions sent with completions..."
                className="w-full resize-none rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1.5 border-t border-zinc-200/70 dark:border-zinc-800 pt-4">
              <label
                htmlFor="settings-persona-prompt"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                Dione Persona
              </label>
              <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                Define Dione’s identity and voice here. This is saved with your account settings, not loaded from a repository file.
              </p>
              <textarea
                id="settings-persona-prompt"
                rows={10}
                maxLength={30000}
                value={draft.personaPrompt}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, personaPrompt: e.target.value }))
                }
                placeholder="Describe Dione’s identity, values, style, and boundaries..."
                className="w-full resize-y rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-xs leading-relaxed text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:border-indigo-500 focus:outline-none"
              />
              <div className="text-right text-[10px] text-zinc-400 dark:text-zinc-500">
                {draft.personaPrompt.length.toLocaleString()} / 30,000
              </div>
            </div>
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-between gap-2 border-t border-zinc-200/80 dark:border-zinc-800 pt-3.5 pb-1">
            <button
              type="button"
              disabled={isSaving}
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800 disabled:opacity-50 transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isSaving}
                onClick={onClose}
                className="rounded-xl border border-zinc-200 dark:border-zinc-700 px-3.5 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving || isLoadingSettings}
                className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 dark:bg-white px-4 py-2 text-xs font-semibold text-white dark:text-zinc-900 hover:bg-zinc-800 dark:hover:bg-zinc-100 disabled:opacity-50 transition-colors shadow-xs"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : savedToast ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                    <span>Saved</span>
                  </>
                ) : (
                  <span>Save Settings</span>
                )}
              </button>
            </div>
          </div>
          <FontSettingsPanel />
          <GithubSettingsPanel />
          </fieldset>
        </form>
      </div>
    </div>
  );
}
