import type {
  ChatSettings,
  GetSettingsResult,
  SaveSettingResult,
} from "@/interface";
import { prisma } from "@/lib/db";
import fs from "node:fs/promises";
import path from "node:path";

const DEFAULT_SETTINGS: ChatSettings = {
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

function sanitizeSettings(input?: Partial<ChatSettings> | null): ChatSettings {
  const rawTemp = Number(input?.temperature);
  const rawMaxTokens = Number(input?.maxTokens);

  return {
    apiKey:
      typeof input?.apiKey === "string"
        ? input.apiKey.trim()
        : DEFAULT_SETTINGS.apiKey,
    completionUrl:
      typeof input?.completionUrl === "string" && input.completionUrl.trim()
        ? input.completionUrl.trim()
        : DEFAULT_SETTINGS.completionUrl,
    model:
      typeof input?.model === "string" && input.model.trim()
        ? input.model.trim()
        : DEFAULT_SETTINGS.model,
    decisionApiUrl: typeof input?.decisionApiUrl === "string" ? input.decisionApiUrl.trim() : "",
    decisionApiKey: typeof input?.decisionApiKey === "string" ? input.decisionApiKey.trim() : "",
    decisionModel: typeof input?.decisionModel === "string" ? input.decisionModel.trim() : "",
    sandboxNetworkPolicy: input?.sandboxNetworkPolicy === "off" || input?.sandboxNetworkPolicy === "ask" || input?.sandboxNetworkPolicy === "allow" ? input.sandboxNetworkPolicy : "allow",
    hostReadonlyPaths: Array.isArray(input?.hostReadonlyPaths) ? input.hostReadonlyPaths.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean).slice(0, 10) : [],
    maxToolRounds: Number.isFinite(Number(input?.maxToolRounds)) ? Math.max(8, Math.min(24, Math.round(Number(input?.maxToolRounds)))) : DEFAULT_SETTINGS.maxToolRounds,
    autoVerifyCode: input?.autoVerifyCode !== false,
    permissionMode: input?.permissionMode === "allow" ? "allow" : "ask",
    temperature: Number.isFinite(rawTemp)
      ? Math.min(2, Math.max(0, rawTemp))
      : DEFAULT_SETTINGS.temperature,
    maxTokens:
      Number.isFinite(rawMaxTokens) && rawMaxTokens >= 64
        ? Math.round(rawMaxTokens)
        : DEFAULT_SETTINGS.maxTokens,
    systemPrompt:
      typeof input?.systemPrompt === "string"
        ? input.systemPrompt
        : DEFAULT_SETTINGS.systemPrompt,
    personaPrompt:
      typeof input?.personaPrompt === "string"
        ? input.personaPrompt.slice(0, 30_000)
        : DEFAULT_SETTINGS.personaPrompt,
    rpApiKey: typeof input?.rpApiKey === "string" ? input.rpApiKey.trim() : DEFAULT_SETTINGS.rpApiKey,
    rpCompletionUrl: typeof input?.rpCompletionUrl === "string" && input.rpCompletionUrl.trim() ? input.rpCompletionUrl.trim() : DEFAULT_SETTINGS.rpCompletionUrl,
    rpModel: typeof input?.rpModel === "string" && input.rpModel.trim() ? input.rpModel.trim() : DEFAULT_SETTINGS.rpModel,
    speechProvider: input?.speechProvider === "kokoro" || input?.speechProvider === "browser" ? input.speechProvider : "freellm",
    speechApiUrl: typeof input?.speechApiUrl === "string" && input.speechApiUrl.trim() ? input.speechApiUrl.trim() : DEFAULT_SETTINGS.speechApiUrl,
    speechApiKey: typeof input?.speechApiKey === "string" ? input.speechApiKey.trim() : "",
    speechModel: typeof input?.speechModel === "string" && input.speechModel.trim() ? input.speechModel.trim() : DEFAULT_SETTINGS.speechModel,
    speechVoice: typeof input?.speechVoice === "string" && input.speechVoice.trim() ? input.speechVoice.trim() : DEFAULT_SETTINGS.speechVoice,
    speechQuality: input?.speechQuality === "high" || input?.speechQuality === "low" ? input.speechQuality : "medium",
    voiceStorePath: typeof input?.voiceStorePath === "string" && input.voiceStorePath.trim() ? input.voiceStorePath.trim() : "voices",
    transcriptionApiUrl: typeof input?.transcriptionApiUrl === "string" && input.transcriptionApiUrl.trim() ? input.transcriptionApiUrl.trim() : DEFAULT_SETTINGS.transcriptionApiUrl,
    transcriptionApiKey: typeof input?.transcriptionApiKey === "string" ? input.transcriptionApiKey.trim() : "",
    transcriptionModel: typeof input?.transcriptionModel === "string" && input.transcriptionModel.trim() ? input.transcriptionModel.trim() : DEFAULT_SETTINGS.transcriptionModel,
    autoSpeak: input?.autoSpeak === true,
    searchProvider: input?.searchProvider === "custom" ? "custom" : "ddgs",
    searchApiUrl: typeof input?.searchApiUrl === "string" ? input.searchApiUrl.trim() : "",
    searchApiKey: typeof input?.searchApiKey === "string" ? input.searchApiKey.trim() : "",
    imageApiUrl: typeof input?.imageApiUrl === "string" && input.imageApiUrl.trim() ? input.imageApiUrl.trim() : DEFAULT_SETTINGS.imageApiUrl,
    imageApiKey: typeof input?.imageApiKey === "string" ? input.imageApiKey.trim() : "",
    imageModel: typeof input?.imageModel === "string" && input.imageModel.trim() ? input.imageModel.trim() : DEFAULT_SETTINGS.imageModel,
    searchMaxResults: Number.isFinite(Number(input?.searchMaxResults)) ? Math.max(1, Math.min(10, Math.round(Number(input?.searchMaxResults)))) : 6,
    playerStoragePath: typeof input?.playerStoragePath === "string" ? input.playerStoragePath.trim() : "",
  };
}

async function ensureVoiceSettingsTable() {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "VoiceSettings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "userId" INTEGER NOT NULL UNIQUE,
    "settings" TEXT NOT NULL DEFAULT '{}',
    CONSTRAINT "VoiceSettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`);
}

async function readVoiceSettings(userId: number): Promise<Partial<ChatSettings>> {
  await ensureVoiceSettingsTable();
  const rows = await prisma.$queryRawUnsafe<Array<{ settings: string }>>(
    'SELECT "settings" FROM "VoiceSettings" WHERE "userId" = ? LIMIT 1', userId,
  );
  try {
    return rows[0]?.settings ? JSON.parse(rows[0].settings) as Partial<ChatSettings> : {};
  } catch {
    return {};
  }
}

async function saveVoiceSettings(userId: number, settings: ChatSettings) {
  await ensureVoiceSettingsTable();
  const voice = {
    decisionApiUrl: settings.decisionApiUrl,
    decisionApiKey: settings.decisionApiKey,
    decisionModel: settings.decisionModel,
    sandboxNetworkPolicy: settings.sandboxNetworkPolicy,
    hostReadonlyPaths: settings.hostReadonlyPaths,
    maxToolRounds: settings.maxToolRounds,
    autoVerifyCode: settings.autoVerifyCode,
    permissionMode: settings.permissionMode,
    speechProvider: settings.speechProvider,
    speechApiUrl: settings.speechApiUrl,
    speechApiKey: settings.speechApiKey,
    speechModel: settings.speechModel,
    speechVoice: settings.speechVoice,
    speechQuality: settings.speechQuality,
    voiceStorePath: settings.voiceStorePath,
    transcriptionApiUrl: settings.transcriptionApiUrl,
    transcriptionApiKey: settings.transcriptionApiKey,
    transcriptionModel: settings.transcriptionModel,
    autoSpeak: settings.autoSpeak,
    searchProvider: settings.searchProvider,
    searchApiUrl: settings.searchApiUrl,
    searchApiKey: settings.searchApiKey,
    imageApiUrl: settings.imageApiUrl,
    imageApiKey: settings.imageApiKey,
    imageModel: settings.imageModel,
    searchMaxResults: settings.searchMaxResults,
    playerStoragePath: settings.playerStoragePath,
    personaPrompt: settings.personaPrompt,
    rpApiKey: settings.rpApiKey,
    rpCompletionUrl: settings.rpCompletionUrl,
    rpModel: settings.rpModel,
  };
  await prisma.$executeRawUnsafe(
    'INSERT INTO "VoiceSettings" ("userId", "settings") VALUES (?, ?) ON CONFLICT("userId") DO UPDATE SET "settings" = excluded."settings"',
    userId, JSON.stringify(voice),
  );
}

async function importLegacyPersona(userId: number, existing: Partial<ChatSettings>): Promise<Partial<ChatSettings>> {
  if (Object.prototype.hasOwnProperty.call(existing, "personaPrompt")) return existing;

  const importPath = path.join(process.cwd(), "data", "persona.import");
  let personaPrompt: string;
  try {
    personaPrompt = (await fs.readFile(importPath, "utf-8")).slice(0, 30_000);
  } catch {
    return existing;
  }
  if (!personaPrompt.trim()) return { ...existing, personaPrompt: "" };

  const migrated = sanitizeSettings({ ...DEFAULT_SETTINGS, ...existing, personaPrompt });
  await saveVoiceSettings(userId, migrated);
  await fs.unlink(importPath).catch(() => undefined);
  return { ...existing, personaPrompt };
}

/**
 * Read persisted settings from SQLite via Prisma, scoped to `userId` when provided.
 */
export async function getSettings(userId?: number): Promise<GetSettingsResult> {
  try {
    const row =
      typeof userId === "number"
        ? await prisma.settings.findUnique({ where: { userId } })
        : await prisma.settings.findFirst({ orderBy: { id: "asc" } });

    const voiceSettings = typeof userId === "number" ? await readVoiceSettings(userId) : {};
    const accountSettings = typeof userId === "number" ? await importLegacyPersona(userId, voiceSettings) : voiceSettings;
    const settings: ChatSettings = row
      ? sanitizeSettings({ ...row, ...accountSettings })
      : sanitizeSettings({ ...DEFAULT_SETTINGS, ...accountSettings });

    return {
      ok: true,
      ...settings,
      settings,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Failed to read settings",
    };
  }
}

/**
 * Create or update the persisted settings row in SQLite via Prisma,
 * scoped to `userId` when provided.
 */
export async function saveSetting(
  settingsData: Partial<ChatSettings>,
  userId?: number
): Promise<SaveSettingResult & { settings?: ChatSettings }> {
  try {
    if (!settingsData || typeof settingsData !== "object") {
      return { ok: false, error: "Invalid settings data" };
    }

    const clean = sanitizeSettings(settingsData);
    const {
      decisionApiUrl: _decisionApiUrl,
      decisionApiKey: _decisionApiKey,
      decisionModel: _decisionModel,
      sandboxNetworkPolicy: _sandboxNetworkPolicy,
      hostReadonlyPaths: _hostReadonlyPaths,
      maxToolRounds: _maxToolRounds,
      autoVerifyCode: _autoVerifyCode,
      permissionMode: _permissionMode,
      speechProvider: _speechProvider, speechApiUrl: _speechApiUrl, speechApiKey: _speechApiKey,
      speechModel: _speechModel, speechVoice: _speechVoice, speechQuality: _speechQuality,
      voiceStorePath: _voiceStorePath,
      transcriptionApiUrl: _transcriptionApiUrl, transcriptionApiKey: _transcriptionApiKey,
      transcriptionModel: _transcriptionModel, autoSpeak: _autoSpeak,
      searchProvider: _searchProvider, searchApiUrl: _searchApiUrl, searchApiKey: _searchApiKey, imageApiUrl: _imageApiUrl, imageApiKey: _imageApiKey, imageModel: _imageModel,
      searchMaxResults: _searchMaxResults, playerStoragePath: _playerStoragePath,
      personaPrompt: _personaPrompt, rpApiKey: _rpApiKey, rpCompletionUrl: _rpCompletionUrl, rpModel: _rpModel, ...chatSettings
    } = clean;

    if (clean.playerStoragePath && !path.isAbsolute(clean.playerStoragePath)) {
      return { ok: false, error: "Video cache folder must be an absolute path, such as /home/you/Videos/HinaCache." };
    }

    const saved =
      typeof userId === "number"
        ? await prisma.settings.upsert({
            where: { userId },
            update: chatSettings,
            create: { user: { connect: { id: userId } }, ...chatSettings },
          })
        : await (async () => {
            const existing = await prisma.settings.findFirst({
              orderBy: { id: "asc" },
              select: { id: true },
            });
            return existing
              ? prisma.settings.update({
                  where: { id: existing.id },
                  data: chatSettings,
                })
              : prisma.settings.create({
                  data: { id: 1, ...chatSettings },
                });
          })();

    if (typeof userId === "number") await saveVoiceSettings(userId, clean);
    const persisted = sanitizeSettings({
      ...clean,
      ...saved,
      ...(typeof userId === "number" ? await readVoiceSettings(userId) : {}),
    });
    if (persisted.apiKey !== clean.apiKey) {
      return { ok: false, error: "The API key did not persist. Your existing settings were kept; try saving again." };
    }
    return {
      ok: true,
      settings: persisted,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Failed to save settings",
    };
  }
}
