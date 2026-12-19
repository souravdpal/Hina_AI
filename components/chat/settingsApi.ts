import type {
  ChatSettings,
  GetSettingsResult,
  SaveSettingResult,
} from "@/interface";
import {
  DEFAULT_CHAT_SETTINGS,
  normalizeChatSettings,
  SETTINGS_STORAGE_KEY,
} from "./types";

export type { GetSettingsResult, SaveSettingResult };

function cacheableSettings(settings: ChatSettings): ChatSettings {
  return {
    ...settings,
    apiKey: "",
    speechApiKey: "",
    transcriptionApiKey: "",
    searchApiKey: "",
    imageApiKey: "",
    personaPrompt: "",
  };
}

/**
 * Fetch persisted settings from `/api/settings` (backed by SQLite/Prisma).
 */
export async function getSettings(): Promise<GetSettingsResult> {
  try {
    const response = await fetch("/api/settings", {
      method: "GET",
      cache: "no-store",
    });
    const data = (await response.json()) as GetSettingsResult;

    if (response.ok && data?.ok) {
      const normalized = normalizeChatSettings(data.settings ?? data);
      if (typeof window !== "undefined") {
        localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(cacheableSettings(normalized)));
      }
      return {
        ok: true,
        ...normalized,
        settings: normalized,
      };
    }

    return {
      ok: false,
      error: data?.error || "Failed to load settings",
    };
  } catch (error) {
    // Fallback to local cache only if network request failed
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
        if (raw) {
          const cached = cacheableSettings(normalizeChatSettings(JSON.parse(raw) as Partial<ChatSettings>));
          localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(cached));
          return { ok: true, ...cached, settings: cached };
        }
      } catch {
        // Ignore invalid local cache
      }
    }

    return {
      ok: false,
      ...DEFAULT_CHAT_SETTINGS,
      error: error instanceof Error ? error.message : "Failed to load settings",
    };
  }
}

/**
 * Persist updated settings to `/api/settings` (backed by SQLite/Prisma).
 * Returns `{ ok: true }` on success.
 */
export async function saveSetting(data: ChatSettings): Promise<SaveSettingResult> {
  try {
    const response = await fetch("/api/settings", {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });

    const result = (await response.json()) as SaveSettingResult & {
      settings?: ChatSettings;
    };

    if (response.ok && result?.ok) {
      const persisted = normalizeChatSettings(result.settings ?? data);
      if (typeof window !== "undefined") {
        localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(cacheableSettings(persisted)));
      }
      return { ok: true, settings: persisted };
    }

    return {
      ok: false,
      error: result?.error || "Failed to save settings",
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Failed to save settings",
    };
  }
}
