import Database from "better-sqlite3";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type {
  VisionFeedbackAction,
  VisionFeedbackProfile,
  VisionImageResult,
  VisionSavedImage,
  VisionSearchDiagnostics,
  VisionSearchSession,
} from "./types";

const globalVisionDb = globalThis as typeof globalThis & {
  hinaVisionDb?: Database.Database;
  hinaVisionDbPath?: string;
};

function resolvedDbPath() {
  return process.env.HINA_VISION_DB_PATH?.trim() || path.join(process.cwd(), "data", "app.db");
}

function db() {
  const targetPath = resolvedDbPath();
  if (!globalVisionDb.hinaVisionDb || globalVisionDb.hinaVisionDbPath !== targetPath) {
    if (globalVisionDb.hinaVisionDb) {
      try { globalVisionDb.hinaVisionDb.close(); } catch { /* ignore */ }
    }
    const database = new Database(targetPath);
    database.pragma("journal_mode = WAL");
    database.pragma("busy_timeout = 5000");
    database.exec(`
      CREATE TABLE IF NOT EXISTS vision_search_sessions (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        conversation_id TEXT NOT NULL,
        message_id INTEGER,
        query TEXT NOT NULL,
        spec_json TEXT NOT NULL,
        results_json TEXT NOT NULL,
        page INTEGER NOT NULL DEFAULT 1,
        has_more INTEGER NOT NULL DEFAULT 0,
        provider TEXT NOT NULL DEFAULT 'Dione Vision',
        diagnostics_json TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS vision_search_session_idx
        ON vision_search_sessions(user_id, conversation_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS vision_image_feedback (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        conversation_id TEXT NOT NULL,
        search_id TEXT NOT NULL,
        result_id TEXT NOT NULL,
        action TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT '',
        styles_json TEXT NOT NULL DEFAULT '[]',
        domain TEXT NOT NULL DEFAULT '',
        perceptual_hash TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(user_id, search_id, result_id, action)
      );
      CREATE INDEX IF NOT EXISTS vision_feedback_user_idx
        ON vision_image_feedback(user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS vision_saved_images (
        user_id INTEGER NOT NULL,
        result_id TEXT NOT NULL,
        search_id TEXT,
        conversation_id TEXT,
        result_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (user_id, result_id)
      );
      CREATE INDEX IF NOT EXISTS vision_saved_user_idx
        ON vision_saved_images(user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS vision_query_cache (
        cache_key TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);

    const sessionCols = database.prepare("PRAGMA table_info(vision_search_sessions)").all() as Array<{ name: string }>;
    if (!sessionCols.some((c) => c.name === "page")) database.exec("ALTER TABLE vision_search_sessions ADD COLUMN page INTEGER NOT NULL DEFAULT 1");
    if (!sessionCols.some((c) => c.name === "has_more")) database.exec("ALTER TABLE vision_search_sessions ADD COLUMN has_more INTEGER NOT NULL DEFAULT 0");
    if (!sessionCols.some((c) => c.name === "provider")) database.exec("ALTER TABLE vision_search_sessions ADD COLUMN provider TEXT NOT NULL DEFAULT 'Dione Vision'");
    if (!sessionCols.some((c) => c.name === "diagnostics_json")) database.exec("ALTER TABLE vision_search_sessions ADD COLUMN diagnostics_json TEXT");

    const fbCols = database.prepare("PRAGMA table_info(vision_image_feedback)").all() as Array<{ name: string }>;
    if (!fbCols.some((c) => c.name === "category")) database.exec("ALTER TABLE vision_image_feedback ADD COLUMN category TEXT NOT NULL DEFAULT ''");
    if (!fbCols.some((c) => c.name === "styles_json")) database.exec("ALTER TABLE vision_image_feedback ADD COLUMN styles_json TEXT NOT NULL DEFAULT '[]'");
    if (!fbCols.some((c) => c.name === "domain")) database.exec("ALTER TABLE vision_image_feedback ADD COLUMN domain TEXT NOT NULL DEFAULT ''");
    if (!fbCols.some((c) => c.name === "perceptual_hash")) database.exec("ALTER TABLE vision_image_feedback ADD COLUMN perceptual_hash TEXT NOT NULL DEFAULT ''");

    globalVisionDb.hinaVisionDb = database;
    globalVisionDb.hinaVisionDbPath = targetPath;
  }
  return globalVisionDb.hinaVisionDb;
}

export function resetVisionDbForTests() {
  if (globalVisionDb.hinaVisionDb) {
    try { globalVisionDb.hinaVisionDb.close(); } catch { /* ignore */ }
  }
  globalVisionDb.hinaVisionDb = undefined;
  globalVisionDb.hinaVisionDbPath = undefined;
}

type SessionRow = {
  id: string;
  user_id: number;
  conversation_id: string;
  message_id: number | null;
  query: string;
  spec_json: string;
  results_json: string;
  page?: number;
  has_more?: number;
  provider?: string;
  diagnostics_json?: string | null;
  created_at: string;
};

function decodeSession(row: SessionRow): VisionSearchSession | undefined {
  try {
    let diagnostics: VisionSearchDiagnostics | undefined;
    if (row.diagnostics_json) {
      try { diagnostics = JSON.parse(row.diagnostics_json) as VisionSearchDiagnostics; } catch { /* ignore */ }
    }
    return {
      id: row.id,
      userId: row.user_id,
      conversationId: row.conversation_id,
      ...(typeof row.message_id === "number" ? { messageId: row.message_id } : {}),
      query: row.query,
      spec: JSON.parse(row.spec_json),
      results: JSON.parse(row.results_json),
      page: Number(row.page ?? 1) || 1,
      hasMore: Boolean(row.has_more),
      provider: row.provider === "Hina Vision" ? "Dione Vision" : row.provider || "Dione Vision",
      ...(diagnostics ? { diagnostics } : {}),
      createdAt: row.created_at,
    };
  } catch {
    return undefined;
  }
}

export function saveVisionSearchSession(
  input: Omit<VisionSearchSession, "id" | "createdAt">,
  messageId?: number,
) {
  const id = randomUUID();
  const results = input.results.slice(0, 90);
  db().prepare(`INSERT INTO vision_search_sessions(
      id, user_id, conversation_id, message_id, query, spec_json, results_json, page, has_more, provider, diagnostics_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(
      id,
      input.userId,
      input.conversationId,
      messageId ?? null,
      input.query.slice(0, 500),
      JSON.stringify(input.spec),
      JSON.stringify(results),
      input.page ?? 1,
      input.hasMore ? 1 : 0,
      input.provider ?? "Dione Vision",
      input.diagnostics ? JSON.stringify(input.diagnostics) : null,
    );

  // Retain the latest 25 search sessions per conversation so older in-chat galleries still load.
  db().prepare(`DELETE FROM vision_search_sessions WHERE user_id = ? AND conversation_id = ? AND id NOT IN
    (SELECT id FROM vision_search_sessions WHERE user_id = ? AND conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 25)`)
    .run(input.userId, input.conversationId, input.userId, input.conversationId);

  return getVisionSearchSession(input.userId, id)!;
}

export function getVisionSearchSession(userId: number, searchId: string) {
  const row = db().prepare(
    `SELECT id, user_id, conversation_id, message_id, query, spec_json, results_json, page, has_more, provider, diagnostics_json, created_at
     FROM vision_search_sessions WHERE user_id = ? AND id = ?`
  ).get(userId, searchId) as SessionRow | undefined;
  return row ? decodeSession(row) : undefined;
}

export function getLatestVisionSearchSession(userId: number, conversationId: string) {
  const row = db().prepare(
    `SELECT id, user_id, conversation_id, message_id, query, spec_json, results_json, page, has_more, provider, diagnostics_json, created_at
     FROM vision_search_sessions WHERE user_id = ? AND conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`
  ).get(userId, conversationId) as SessionRow | undefined;
  return row ? decodeSession(row) : undefined;
}

export function listVisionSearchSessions(userId: number, limit = 20) {
  const rows = db().prepare(
    `SELECT id, user_id, conversation_id, message_id, query, spec_json, results_json, page, has_more, provider, diagnostics_json, created_at
     FROM vision_search_sessions WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`
  ).all(userId, Math.max(1, Math.min(50, limit))) as SessionRow[];
  return rows.flatMap((row) => {
    const decoded = decodeSession(row);
    return decoded ? [decoded] : [];
  });
}

export function linkVisionSearchToMessage(userId: number, conversationId: string, searchId: string, messageId: number) {
  db().prepare("UPDATE vision_search_sessions SET message_id = ? WHERE user_id = ? AND conversation_id = ? AND id = ?")
    .run(messageId, userId, conversationId, searchId);
}

export function getVisionSearchesForMessage(userId: number, conversationId: string, messageId: number) {
  const rows = db().prepare(
    `SELECT id, user_id, conversation_id, message_id, query, spec_json, results_json, page, has_more, provider, diagnostics_json, created_at
     FROM vision_search_sessions WHERE user_id = ? AND conversation_id = ? AND message_id = ? ORDER BY created_at ASC, rowid ASC`
  ).all(userId, conversationId, messageId) as SessionRow[];
  return rows.flatMap((row) => {
    const decoded = decodeSession(row);
    return decoded ? [decoded] : [];
  });
}

function extractDomain(rawUrl: string) {
  try {
    return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function recordVisionFeedback(
  userId: number,
  conversationId: string,
  searchId: string,
  resultId: string,
  action: VisionFeedbackAction,
  metadata?: { result?: VisionImageResult },
) {
  const session = searchId ? getVisionSearchSession(userId, searchId) : undefined;
  const matchedResult = session?.results.find((item) => item.id === resultId) ?? metadata?.result;
  if (session && session.conversationId !== conversationId) return false;
  if (session && !matchedResult) return false;

  const category = session?.spec.category ?? "";
  const styles = JSON.stringify(session?.spec.style ?? []);
  const domain = matchedResult ? extractDomain(matchedResult.url || matchedResult.imageUrl) : "";
  const perceptualHash = matchedResult?.perceptualHash ?? "";

  db().prepare(`INSERT INTO vision_image_feedback(
      user_id, conversation_id, search_id, result_id, action, category, styles_json, domain, perceptual_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, search_id, result_id, action) DO UPDATE SET
      category = CASE WHEN excluded.category != '' THEN excluded.category ELSE vision_image_feedback.category END,
      domain = CASE WHEN excluded.domain != '' THEN excluded.domain ELSE vision_image_feedback.domain END,
      perceptual_hash = CASE WHEN excluded.perceptual_hash != '' THEN excluded.perceptual_hash ELSE vision_image_feedback.perceptual_hash END`)
    .run(userId, conversationId, searchId || "direct", resultId, action, category, styles, domain, perceptualHash);

  if (action === "saved" && matchedResult) {
    saveVisionImage(userId, matchedResult, { searchId, conversationId });
  }
  return true;
}

export function getVisionFeedbackScores(userId: number, resultIds: string[]) {
  if (!resultIds.length) return new Map<string, number>();
  const placeholders = resultIds.map(() => "?").join(",");
  const rows = db().prepare(`SELECT result_id, action FROM vision_image_feedback WHERE user_id = ? AND result_id IN (${placeholders})`)
    .all(userId, ...resultIds) as Array<{ result_id: string; action: VisionFeedbackAction }>;
  const scores = new Map<string, number>();
  for (const row of rows) {
    const delta = row.action === "rejected" ? -0.35 : row.action === "saved" ? 0.14 : row.action === "opened" ? 0.05 : 0.03;
    scores.set(row.result_id, (scores.get(row.result_id) ?? 0) + delta);
  }
  return scores;
}

export function getVisionFeedbackProfile(userId: number): VisionFeedbackProfile {
  const rows = db().prepare(
    `SELECT result_id, action, category, styles_json, domain, perceptual_hash
     FROM vision_image_feedback WHERE user_id = ? ORDER BY created_at DESC LIMIT 500`
  ).all(userId) as Array<{
    result_id: string;
    action: VisionFeedbackAction;
    category: string;
    styles_json: string;
    domain: string;
    perceptual_hash: string;
  }>;

  const savedRows = db().prepare("SELECT result_id FROM vision_saved_images WHERE user_id = ?")
    .all(userId) as Array<{ result_id: string }>;

  const resultScores = new Map<string, number>();
  const rejectedResultIds = new Set<string>();
  const rejectedHashes = new Set<string>();
  const rejectedDomains = new Set<string>();
  const preferredCategories = new Map<string, number>();
  const preferredStyles = new Map<string, number>();
  const preferredDomains = new Map<string, number>();
  const domainPenaltyCount = new Map<string, number>();

  for (const row of rows) {
    const weight = row.action === "rejected" ? -0.35 : row.action === "saved" ? 0.14 : row.action === "opened" ? 0.05 : 0.02;
    resultScores.set(row.result_id, Math.max(-0.5, Math.min(0.3, (resultScores.get(row.result_id) ?? 0) + weight)));

    if (row.action === "rejected") {
      rejectedResultIds.add(row.result_id);
      if (row.perceptual_hash) rejectedHashes.add(row.perceptual_hash);
      if (row.domain) {
        const count = (domainPenaltyCount.get(row.domain) ?? 0) + 1;
        domainPenaltyCount.set(row.domain, count);
        if (count >= 3) rejectedDomains.add(row.domain);
        preferredDomains.set(row.domain, Math.max(-0.15, (preferredDomains.get(row.domain) ?? 0) - 0.05));
      }
    } else {
      if (row.category && row.category !== "general") {
        const catDelta = row.action === "saved" ? 0.06 : row.action === "opened" ? 0.025 : 0.015;
        preferredCategories.set(row.category, Math.min(0.15, (preferredCategories.get(row.category) ?? 0) + catDelta));
      }
      if (row.domain) {
        const domDelta = row.action === "saved" ? 0.05 : row.action === "opened" ? 0.02 : 0.01;
        preferredDomains.set(row.domain, Math.min(0.12, (preferredDomains.get(row.domain) ?? 0) + domDelta));
      }
      try {
        const styles = JSON.parse(row.styles_json) as string[];
        if (Array.isArray(styles)) {
          for (const style of styles) {
            const key = String(style).toLowerCase();
            if (!key) continue;
            preferredStyles.set(key, Math.min(0.12, (preferredStyles.get(key) ?? 0) + (row.action === "saved" ? 0.04 : 0.015)));
          }
        }
      } catch { /* ignore */ }
    }
  }

  return {
    resultScores,
    rejectedResultIds,
    rejectedHashes,
    rejectedDomains,
    preferredCategories,
    preferredStyles,
    preferredDomains,
    savedIds: new Set(savedRows.map((row) => row.result_id)),
  };
}

export function saveVisionImage(
  userId: number,
  result: VisionImageResult,
  meta?: { searchId?: string; conversationId?: string },
) {
  db().prepare(`INSERT INTO vision_saved_images(user_id, result_id, search_id, conversation_id, result_json)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, result_id) DO UPDATE SET
      search_id = COALESCE(excluded.search_id, vision_saved_images.search_id),
      conversation_id = COALESCE(excluded.conversation_id, vision_saved_images.conversation_id),
      result_json = excluded.result_json`)
    .run(userId, result.id, meta?.searchId ?? null, meta?.conversationId ?? null, JSON.stringify(result));
  return true;
}

export function unsaveVisionImage(userId: number, resultId: string) {
  const info = db().prepare("DELETE FROM vision_saved_images WHERE user_id = ? AND result_id = ?").run(userId, resultId);
  return info.changes > 0;
}

export function listSavedVisionImages(userId: number, limit = 100): VisionSavedImage[] {
  const rows = db().prepare(
    `SELECT user_id, result_id, search_id, conversation_id, result_json, created_at
     FROM vision_saved_images WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`
  ).all(userId, Math.max(1, Math.min(200, limit))) as Array<{
    user_id: number;
    result_id: string;
    search_id: string | null;
    conversation_id: string | null;
    result_json: string;
    created_at: string;
  }>;
  return rows.flatMap((row) => {
    try {
      return [{
        userId: row.user_id,
        resultId: row.result_id,
        ...(row.search_id ? { searchId: row.search_id } : {}),
        ...(row.conversation_id ? { conversationId: row.conversation_id } : {}),
        result: JSON.parse(row.result_json) as VisionImageResult,
        createdAt: row.created_at,
      }];
    } catch {
      return [];
    }
  });
}

export function getCachedVisionQuery<T>(cacheKey: string): T | undefined {
  const now = Math.floor(Date.now() / 1000);
  const row = db().prepare("SELECT payload_json, expires_at FROM vision_query_cache WHERE cache_key = ?")
    .get(cacheKey) as { payload_json: string; expires_at: number } | undefined;
  if (!row) return undefined;
  if (row.expires_at <= now) {
    db().prepare("DELETE FROM vision_query_cache WHERE cache_key = ?").run(cacheKey);
    return undefined;
  }
  try {
    return JSON.parse(row.payload_json) as T;
  } catch {
    return undefined;
  }
}

export function setCachedVisionQuery(cacheKey: string, payload: unknown, ttlSeconds = 600) {
  const expiresAt = Math.floor(Date.now() / 1000) + Math.max(30, Math.min(1800, ttlSeconds));
  db().prepare(`INSERT INTO vision_query_cache(cache_key, payload_json, expires_at)
    VALUES (?, ?, ?)
    ON CONFLICT(cache_key) DO UPDATE SET payload_json = excluded.payload_json, expires_at = excluded.expires_at`)
    .run(cacheKey, JSON.stringify(payload), expiresAt);
  db().prepare("DELETE FROM vision_query_cache WHERE expires_at <= ?").run(Math.floor(Date.now() / 1000));
}

export function clearVisionHistory(userId: number, options?: { includeSaved?: boolean }) {
  const clear = db().transaction(() => {
    const sessions = db().prepare("DELETE FROM vision_search_sessions WHERE user_id = ?").run(userId).changes;
    const feedback = db().prepare("DELETE FROM vision_image_feedback WHERE user_id = ?").run(userId).changes;
    const saved = options?.includeSaved ? db().prepare("DELETE FROM vision_saved_images WHERE user_id = ?").run(userId).changes : 0;
    const cache = db().prepare("DELETE FROM vision_query_cache").run().changes;
    return { sessions, feedback, saved, cache };
  });
  return clear();
}

export function visionResultsForChat(session: VisionSearchSession, savedIds?: Set<string>) {
  return {
    query: session.query,
    kind: "images" as const,
    provider: session.provider || "Dione Vision",
    searchId: session.id,
    spec: session.spec,
    hasMore: session.hasMore,
    page: session.page,
    ...(session.diagnostics ? { providerStats: session.diagnostics.providers } : {}),
    ...(savedIds ? { savedIds: [...savedIds] } : {}),
    results: session.results as VisionImageResult[],
  };
}
