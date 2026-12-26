import type {
  ChatMode,
  ChatSession,
  ChatSettings,
  ChatStreamEvent,
  Message,
  ModeOption,
  SkillGuiArtifact,
} from "@/interface";

export type { ChatMode, ChatSession, ChatSettings, ChatStreamEvent, Message, ModeOption, SkillGuiArtifact };

export const CHAT_MODES: ModeOption[] = [
  {
    id: "chess",
    label: "Chess",
    tagline: "Play with Dione",
    description: "Play Dione in a live chess board inside the chat",
    accentColor: "from-amber-500 to-orange-500",
    badgeClass: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  },
  {
    id: "rp",
    label: "RP",
    tagline: "Roleplay & Story",
    description: "Expressive character dialogue, creative storytelling, and immersive replies",
    accentColor: "from-pink-500 to-rose-500",
    badgeClass: "bg-pink-50 text-pink-600 dark:bg-pink-500/15 dark:text-pink-300",
  },
  {
    id: "coding",
    label: "Coding",
    tagline: "Dev & Debug",
    description: "Clean code, algorithms, architecture, and technical math derivations",
    accentColor: "from-indigo-500 to-blue-500",
    badgeClass: "bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300",
  },
  {
    id: "agentic",
    label: "Agentic",
    tagline: "Multi-step Plan",
    description: "Structured reasoning, step-by-step execution plans, and tool workflows",
    accentColor: "from-violet-500 to-purple-500",
    badgeClass: "bg-violet-50 text-violet-600 dark:bg-violet-500/15 dark:text-violet-300",
  },
  {
    id: "live",
    label: "Live",
    tagline: "Real-time Info",
    description: "Up-to-date real-time information, live facts, and current context",
    accentColor: "from-emerald-500 to-teal-500",
    badgeClass: "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300",
  },
];

export const DEFAULT_CHAT_SETTINGS: ChatSettings = {
  apiKey: "",
  completionUrl: "https://api.openai.com/v1/chat/completions",
  model: "gpt-4o-mini",
  decisionApiUrl: "",
  decisionApiKey: "",
  decisionModel: "",
  sandboxNetworkPolicy: "allow",
  hostReadonlyPaths: [],
  maxToolRounds: 16,
  autoVerifyCode: true,
  permissionMode: "ask",
  temperature: 0.7,
  maxTokens: 2048,
  systemPrompt: "",
  personaPrompt: "",
  rpApiKey: "",
  rpCompletionUrl: "https://api.openai.com/v1/chat/completions",
  rpModel: "gpt-4o-mini",
  speechProvider: "freellm",
  speechApiUrl: "https://api.openai.com/v1/audio/speech",
  speechApiKey: "",
  speechModel: "tts-1",
  speechVoice: "nova",
  speechQuality: "medium",
  voiceStorePath: "voices",
  transcriptionApiUrl: "https://api.openai.com/v1/audio/transcriptions",
  transcriptionApiKey: "",
  transcriptionModel: "whisper-1",
  autoSpeak: false,
  searchProvider: "ddgs",
  searchApiUrl: "",
  searchApiKey: "",
  imageApiUrl: "https://api.openai.com/v1/images/generations",
  imageApiKey: "",
  imageModel: "gpt-image-1",
  searchMaxResults: 6,
  playerStoragePath: "",
};

export const SETTINGS_STORAGE_KEY = "hina-chat-settings";

export function normalizeChatSettings(
  incoming?: Partial<ChatSettings> | null
): ChatSettings {
  if (!incoming) return DEFAULT_CHAT_SETTINGS;
  return {
    apiKey: typeof incoming.apiKey === "string" ? incoming.apiKey : "",
    completionUrl:
      typeof incoming.completionUrl === "string" && incoming.completionUrl.trim()
        ? incoming.completionUrl
        : DEFAULT_CHAT_SETTINGS.completionUrl,
    model:
      typeof incoming.model === "string" && incoming.model.trim()
        ? incoming.model
        : DEFAULT_CHAT_SETTINGS.model,
    temperature:
      typeof incoming.temperature === "number"
        ? Math.min(2, Math.max(0, incoming.temperature))
        : DEFAULT_CHAT_SETTINGS.temperature,
    maxTokens:
      typeof incoming.maxTokens === "number" && incoming.maxTokens > 0
        ? incoming.maxTokens
        : DEFAULT_CHAT_SETTINGS.maxTokens,
    systemPrompt:
      typeof incoming.systemPrompt === "string" ? incoming.systemPrompt : "",
    personaPrompt:
      typeof incoming.personaPrompt === "string" ? incoming.personaPrompt.slice(0, 30_000) : "",
    rpApiKey: typeof incoming.rpApiKey === "string" ? incoming.rpApiKey : "",
    rpCompletionUrl: typeof incoming.rpCompletionUrl === "string" && incoming.rpCompletionUrl.trim() ? incoming.rpCompletionUrl : DEFAULT_CHAT_SETTINGS.rpCompletionUrl,
    rpModel: typeof incoming.rpModel === "string" && incoming.rpModel.trim() ? incoming.rpModel : DEFAULT_CHAT_SETTINGS.rpModel,
    speechProvider: incoming.speechProvider === "kokoro" || incoming.speechProvider === "browser" ? incoming.speechProvider : "freellm",
    speechApiUrl: typeof incoming.speechApiUrl === "string" && incoming.speechApiUrl.trim() ? incoming.speechApiUrl : DEFAULT_CHAT_SETTINGS.speechApiUrl,
    speechApiKey: typeof incoming.speechApiKey === "string" ? incoming.speechApiKey : "",
    speechModel: typeof incoming.speechModel === "string" && incoming.speechModel.trim() ? incoming.speechModel : DEFAULT_CHAT_SETTINGS.speechModel,
    speechVoice: typeof incoming.speechVoice === "string" && incoming.speechVoice.trim() ? incoming.speechVoice : DEFAULT_CHAT_SETTINGS.speechVoice,
    speechQuality: incoming.speechQuality === "high" || incoming.speechQuality === "low" ? incoming.speechQuality : "medium",
    voiceStorePath: typeof incoming.voiceStorePath === "string" && incoming.voiceStorePath.trim() ? incoming.voiceStorePath.trim() : "voices",
    transcriptionApiUrl: typeof incoming.transcriptionApiUrl === "string" && incoming.transcriptionApiUrl.trim() ? incoming.transcriptionApiUrl : DEFAULT_CHAT_SETTINGS.transcriptionApiUrl,
    transcriptionApiKey: typeof incoming.transcriptionApiKey === "string" ? incoming.transcriptionApiKey : "",
    transcriptionModel: typeof incoming.transcriptionModel === "string" && incoming.transcriptionModel.trim() ? incoming.transcriptionModel : DEFAULT_CHAT_SETTINGS.transcriptionModel,
    autoSpeak: incoming.autoSpeak === true,
    searchProvider: incoming.searchProvider === "custom" ? "custom" : "ddgs",
    searchApiUrl: typeof incoming.searchApiUrl === "string" ? incoming.searchApiUrl.trim() : "",
    searchApiKey: typeof incoming.searchApiKey === "string" ? incoming.searchApiKey : "",
    imageApiUrl: typeof incoming.imageApiUrl === "string" ? incoming.imageApiUrl.trim() : "",
    imageApiKey: typeof incoming.imageApiKey === "string" ? incoming.imageApiKey : "",
    imageModel: typeof incoming.imageModel === "string" && incoming.imageModel.trim() ? incoming.imageModel.trim() : "gpt-image-1",
    searchMaxResults: typeof incoming.searchMaxResults === "number" ? Math.max(1, Math.min(10, Math.round(incoming.searchMaxResults))) : 6,
    decisionApiUrl: typeof incoming.decisionApiUrl === "string" ? incoming.decisionApiUrl.trim() : "",
    decisionApiKey: typeof incoming.decisionApiKey === "string" ? incoming.decisionApiKey : "",
    decisionModel: typeof incoming.decisionModel === "string" ? incoming.decisionModel.trim() : "",
    sandboxNetworkPolicy: incoming.sandboxNetworkPolicy === "off" || incoming.sandboxNetworkPolicy === "ask" || incoming.sandboxNetworkPolicy === "allow" ? incoming.sandboxNetworkPolicy : "allow",
    hostReadonlyPaths: Array.isArray(incoming.hostReadonlyPaths) ? incoming.hostReadonlyPaths.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean).slice(0, 10) : [],
    maxToolRounds: typeof incoming.maxToolRounds === "number" ? Math.max(8, Math.min(24, Math.round(incoming.maxToolRounds))) : 16,
    autoVerifyCode: incoming.autoVerifyCode !== false,
    permissionMode: incoming.permissionMode === "allow" ? "allow" : "ask",
    playerStoragePath: typeof incoming.playerStoragePath === "string" ? incoming.playerStoragePath.trim() : "",
  };
}

export const createEmptySession = (mode: ChatMode = "coding"): ChatSession => ({
  id: "session-default",
  title: "New conversation",
  updatedAt: "Just now",
  mode,
  modeIsolated: true,
  messages: [],
});
