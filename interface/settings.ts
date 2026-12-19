export interface ChatSettings {
  apiKey: string;
  completionUrl: string;
  model: string;
  decisionApiUrl: string;
  decisionApiKey: string;
  decisionModel: string;
  sandboxNetworkPolicy: "off" | "ask" | "allow";
  hostReadonlyPaths: string[];
  maxToolRounds: number;
  autoVerifyCode: boolean;
  permissionMode: "ask" | "allow";
  temperature: number;
  maxTokens: number;
  systemPrompt: string;
  personaPrompt: string;
  rpApiKey: string;
  rpCompletionUrl: string;
  rpModel: string;
  speechProvider: "freellm" | "kokoro" | "browser";
  speechApiUrl: string;
  speechApiKey: string;
  speechModel: string;
  speechVoice: string;
  speechQuality: "high" | "medium" | "low";
  voiceStorePath: string;
  transcriptionApiUrl: string;
  transcriptionApiKey: string;
  transcriptionModel: string;
  autoSpeak: boolean;
  searchProvider: "ddgs" | "custom";
  searchApiUrl: string;
  searchApiKey: string;
  imageApiUrl: string;
  imageApiKey: string;
  imageModel: string;
  searchMaxResults: number;
  playerStoragePath: string;
}

export interface SaveSettingResult {
  ok: boolean;
  error?: string;
  settings?: Partial<ChatSettings>;
}

export interface GetSettingsResult extends Partial<ChatSettings> {
  ok: boolean;
  settings?: Partial<ChatSettings>;
  error?: string;
}
