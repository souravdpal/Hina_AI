import Database from "better-sqlite3";
import path from "node:path";
import type { SkillGuiArtifact } from "@/interface/chat";

export interface LongTermMemory {
  id: number;
  entity: string;
  attribute: string;
  value: string;
  content: string;
  category: string;
  importance: number;
}

export type MemoryMode = "rp" | "coding" | "agentic" | "live" | "chess";
export type AgentTaskStatus = "running" | "working" | "completed" | "interrupted";
export interface AgentTaskState { status: AgentTaskStatus; updatedAt: string; detail?: string }

const SOURCE_HEADER_RE = /^\s*(?:#{1,6}\s*)?(?:sources?|references?|citations?|artifacts?(?:\s*&\s*media)?|search results?|related images?|images? for|videos? for|links?)\s*[:：[(]?\s*$/i;
const TOOL_NOISE_RE = /^\s*(?:HINA_GUI_EVENT\b|(?:using|opening|searching|fetching)\s+(?:the\s+)?(?:web|image|video|skill)\b|search failed\b|tool (?:call|result)\b|\[tool\b)/i;
const RAW_URL_RE = /(?:https?:\/\/|www\.)\S+/gi;

/**
 * Prepare a retrieval-only copy of text for memory/context prompts. The stored
 * transcript and its artifacts are never changed by this filter.
 */
function memorySafeText(input: string, maxLength = 900) {
  const lines = input
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/<https?:\/\/[^>]+>/gi, " ")
    .split(/\r?\n/);
  const cleaned: string[] = [];
  let inSources = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      inSources = false;
      continue;
    }
    if (SOURCE_HEADER_RE.test(line)) {
      inSources = true;
      continue;
    }
    if (inSources || TOOL_NOISE_RE.test(line)) continue;
    // Source-list entries usually consist of a linked title, citation number,
    // and URL. Drop the whole line; inline links elsewhere keep their label.
    if (/^\s*(?:(?:\d+[.)]|[-*•])\s*)?(?:\[\d+\]\s*)?(?:\[[^\]]+\]\(https?:\/\/|https?:\/\/|www\.)/i.test(line)) continue;
    if (/^\s*(?:\d+[.)]|[-*•])\s/.test(line) && /(?:https?:\/\/|www\.)/i.test(line)) continue;

    const withoutLinks = line
      .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/gi, "$1")
      .replace(/\[(?:source\s*)?\d+\]/gi, " ")
      .replace(RAW_URL_RE, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (/(?:https?:\/\/|www\.)/i.test(line) && (withoutLinks.match(/[\p{L}\p{N}]{2,}/gu)?.length ?? 0) < 7) continue;
    if (withoutLinks) cleaned.push(withoutLinks);
  }

  return cleaned.join(" ").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function hasUsefulMemoryText(text: string) {
  const words = text.match(/[\p{L}\p{N}]{2,}/gu) ?? [];
  return text.length >= 10 && words.length >= 2;
}

function memoryForContext(memory: LongTermMemory): LongTermMemory | undefined {
  const entity = memorySafeText(memory.entity, 120);
  const attribute = memorySafeText(memory.attribute, 120);
  const value = memorySafeText(memory.value, 500);
  const content = memorySafeText(memory.content, 700);
  if (!hasUsefulMemoryText(content) || value.length < 2) return undefined;
  return { ...memory, entity, attribute, value, content };
}

export interface ChessStoredState {
  gameId: string;
  fen: string;
  moves: string[];
  mood: string;
  skillLevel: number;
  evaluation?: string;
  active: boolean;
  status?: string;
  summary?: string;
}

export interface RpCharacter {
  id: string;
  name: string;
  tagline: string;
  persona: string;
  imageUrl: string;
  createdAt: string;
  updatedAt: string;
}

const globalForMemoryDb = globalThis as typeof globalThis & {
  hinaMemoryDb?: Database.Database;
};

function getDatabase() {
  if (globalForMemoryDb.hinaMemoryDb) return globalForMemoryDb.hinaMemoryDb;

  const db = new Database(path.join(process.cwd(), "data", "app.db"));
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_sessions (
      id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL DEFAULT 'New conversation',
      mode TEXT NOT NULL DEFAULT 'coding',
      mode_isolated INTEGER NOT NULL DEFAULT 0,
      rp_character_id TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, id)
    );
    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      artifacts_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id, session_id) REFERENCES chat_sessions(user_id, id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS chat_messages_history_idx
      ON chat_messages(user_id, session_id, id DESC);
    CREATE TABLE IF NOT EXISTS agent_task_states (
      user_id INTEGER NOT NULL,
      session_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('running', 'working', 'completed', 'interrupted')),
      detail TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, session_id),
      FOREIGN KEY (user_id, session_id) REFERENCES chat_sessions(user_id, id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS chess_game_states (
      user_id INTEGER NOT NULL,
      session_id TEXT NOT NULL,
      game_id TEXT NOT NULL,
      fen TEXT NOT NULL,
      moves_json TEXT NOT NULL DEFAULT '[]',
      mood TEXT NOT NULL DEFAULT 'relaxed',
      skill_level INTEGER NOT NULL DEFAULT 8,
      evaluation TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'ongoing',
      summary TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, session_id),
      FOREIGN KEY (user_id, session_id) REFERENCES chat_sessions(user_id, id) ON DELETE CASCADE
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS chat_message_fts USING fts5(
      message_id UNINDEXED,
      user_id UNINDEXED,
      session_id UNINDEXED,
      role UNINDEXED,
      content,
      tokenize='porter unicode61'
    );
    CREATE TRIGGER IF NOT EXISTS chat_messages_fts_insert AFTER INSERT ON chat_messages BEGIN
      INSERT INTO chat_message_fts(message_id, user_id, session_id, role, content)
      VALUES (new.id, new.user_id, new.session_id, new.role, new.content);
    END;
    CREATE TRIGGER IF NOT EXISTS chat_messages_fts_delete AFTER DELETE ON chat_messages BEGIN
      DELETE FROM chat_message_fts WHERE message_id = old.id;
    END;
    CREATE TRIGGER IF NOT EXISTS chat_messages_fts_update AFTER UPDATE ON chat_messages BEGIN
      DELETE FROM chat_message_fts WHERE message_id = old.id;
      INSERT INTO chat_message_fts(message_id, user_id, session_id, role, content)
      VALUES (new.id, new.user_id, new.session_id, new.role, new.content);
    END;
    INSERT INTO chat_message_fts(message_id, user_id, session_id, role, content)
      SELECT CAST(m.id AS TEXT), CAST(m.user_id AS TEXT), m.session_id, m.role, m.content
      FROM chat_messages m
      WHERE NOT EXISTS (SELECT 1 FROM chat_message_fts f WHERE f.message_id = CAST(m.id AS TEXT));
    CREATE TABLE IF NOT EXISTS long_term_memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      mode TEXT NOT NULL DEFAULT 'shared',
      entity TEXT NOT NULL,
      attribute TEXT NOT NULL,
      value TEXT NOT NULL,
      content TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'general',
      importance INTEGER NOT NULL DEFAULT 3 CHECK (importance BETWEEN 1 AND 5),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      rp_character_id TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, mode, rp_character_id, entity, attribute)
    );
    CREATE TABLE IF NOT EXISTS rp_characters (
      id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      tagline TEXT NOT NULL DEFAULT '',
      persona TEXT NOT NULL,
      image_url TEXT NOT NULL DEFAULT '',
      archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, id)
    );
    CREATE INDEX IF NOT EXISTS long_term_memories_eav_idx
      ON long_term_memories(user_id, entity COLLATE NOCASE, attribute COLLATE NOCASE);
    CREATE VIRTUAL TABLE IF NOT EXISTS long_term_memory_fts USING fts5(
      memory_id UNINDEXED,
      user_id UNINDEXED,
      entity,
      attribute,
      value,
      content,
      category,
      tokenize='porter unicode61'
    );
  `);
  // Older app.db files predate mode boundaries. Keep their content marked as
  // legacy shared data so it is only available through an explicit lookup.
  const sessionColumns = db.prepare("PRAGMA table_info(chat_sessions)").all() as { name: string }[];
  if (!sessionColumns.some((column) => column.name === "mode_isolated")) {
    db.exec("ALTER TABLE chat_sessions ADD COLUMN mode_isolated INTEGER NOT NULL DEFAULT 0");
  }
  if (!sessionColumns.some((column) => column.name === "rp_character_id")) db.exec("ALTER TABLE chat_sessions ADD COLUMN rp_character_id TEXT");
  const messageColumns = db.prepare("PRAGMA table_info(chat_messages)").all() as { name: string }[];
  if (!messageColumns.some((column) => column.name === "artifacts_json")) {
    db.exec("ALTER TABLE chat_messages ADD COLUMN artifacts_json TEXT NOT NULL DEFAULT '[]'");
  }
  db.exec(`CREATE TABLE IF NOT EXISTS player_history (
    user_id INTEGER NOT NULL,
    source_url TEXT NOT NULL,
    session_id TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT 'Video',
    quality TEXT NOT NULL DEFAULT 'best',
    resume_time REAL NOT NULL DEFAULT 0,
    duration REAL NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, source_url)
  )`);
  const memoryColumns = db.prepare("PRAGMA table_info(long_term_memories)").all() as { name: string }[];
  if (!memoryColumns.some((column) => column.name === "mode")) {
    db.exec("ALTER TABLE long_term_memories ADD COLUMN mode TEXT NOT NULL DEFAULT 'shared'");
  }
  const memoryUniqueIndexes = db.prepare("PRAGMA index_list(long_term_memories)").all() as { name: string; unique: number }[];
  const hasLegacyGlobalUnique = memoryUniqueIndexes.some((index) => {
    if (!index.unique) return false;
    const columns = db.prepare(`PRAGMA index_info(${JSON.stringify(index.name)})`).all() as { name: string }[];
    return columns.map((column) => column.name).join(",") === "user_id,entity,attribute";
  });
  if (hasLegacyGlobalUnique) {
    db.exec(`BEGIN IMMEDIATE;
      ALTER TABLE long_term_memories RENAME TO long_term_memories_legacy;
      CREATE TABLE long_term_memories (
        id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, mode TEXT NOT NULL DEFAULT 'shared',
        entity TEXT NOT NULL, attribute TEXT NOT NULL, value TEXT NOT NULL, content TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'general', importance INTEGER NOT NULL DEFAULT 3 CHECK (importance BETWEEN 1 AND 5),
        created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(user_id, mode, entity, attribute)
      );
      INSERT INTO long_term_memories SELECT id, user_id, mode, entity, attribute, value, content, category, importance, created_at, updated_at FROM long_term_memories_legacy;
      DROP TABLE long_term_memories_legacy;
      COMMIT;`);
  }
  db.exec("CREATE INDEX IF NOT EXISTS long_term_memories_mode_idx ON long_term_memories(user_id, mode, updated_at DESC)");
  db.exec(`INSERT INTO long_term_memory_fts (memory_id, user_id, entity, attribute, value, content, category)
    SELECT CAST(m.id AS TEXT), CAST(m.user_id AS TEXT), m.entity, m.attribute, m.value, m.content, m.category
    FROM long_term_memories m
    WHERE NOT EXISTS (
      SELECT 1 FROM long_term_memory_fts f
      WHERE f.memory_id = CAST(m.id AS TEXT) AND f.user_id = CAST(m.user_id AS TEXT)
    )`);
  const ltmCols = db.prepare("PRAGMA table_info(long_term_memories)").all() as { name: string }[];
  if (ltmCols.length > 0 && !ltmCols.some((c) => c.name === "rp_character_id")) {
    db.exec(`CREATE TABLE long_term_memories_v2 (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, mode TEXT NOT NULL DEFAULT 'shared', rp_character_id TEXT NOT NULL DEFAULT '', entity TEXT NOT NULL, attribute TEXT NOT NULL, value TEXT NOT NULL, content TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'general', importance INTEGER NOT NULL DEFAULT 3 CHECK (importance BETWEEN 1 AND 5), created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(user_id, mode, rp_character_id, entity, attribute)); INSERT INTO long_term_memories_v2 (id,user_id,mode,rp_character_id,entity,attribute,value,content,category,importance,created_at,updated_at) SELECT id,user_id,mode,'',entity,attribute,value,content,category,importance,created_at,updated_at FROM long_term_memories; DROP TABLE long_term_memories; ALTER TABLE long_term_memories_v2 RENAME TO long_term_memories;`);
  }
  globalForMemoryDb.hinaMemoryDb = db;
  return db;
}

// Next dev can retain the database connection in globalThis across module
// reloads. Keep this small migration next to its queries so an already-open
// connection also sees the chess table added after it was first initialized.
function ensureChessGameStatesTable(db = getDatabase()) {
  db.exec(`CREATE TABLE IF NOT EXISTS chess_game_states (
    user_id INTEGER NOT NULL,
    session_id TEXT NOT NULL,
    game_id TEXT NOT NULL,
    fen TEXT NOT NULL,
    moves_json TEXT NOT NULL DEFAULT '[]',
    mood TEXT NOT NULL DEFAULT 'relaxed',
    skill_level INTEGER NOT NULL DEFAULT 8,
    evaluation TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'ongoing',
    summary TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, session_id),
    FOREIGN KEY (user_id, session_id) REFERENCES chat_sessions(user_id, id) ON DELETE CASCADE
  )`);
  return db;
}

function ensureMessageArtifactsColumn(db = getDatabase()) {
  const columns = db.prepare("PRAGMA table_info(chat_messages)").all() as { name: string }[];
  if (!columns.some((column) => column.name === "artifacts_json")) {
    db.exec("ALTER TABLE chat_messages ADD COLUMN artifacts_json TEXT NOT NULL DEFAULT '[]'");
  }
  return db;
}

function ensureRpCharacterSessionColumn(db = getDatabase()) {
  // Keep this migration outside the one-time initializer because Next dev can
  // retain the SQLite connection across hot reloads.
  const columns = db.prepare("PRAGMA table_info(chat_sessions)").all() as { name: string }[];
  if (!columns.some((column) => column.name === "rp_character_id")) db.exec("ALTER TABLE chat_sessions ADD COLUMN rp_character_id TEXT");
  return db;
}

function ensurePlayerHistoryTable(db = getDatabase()) {
  db.exec(`CREATE TABLE IF NOT EXISTS player_history (
    user_id INTEGER NOT NULL,
    source_url TEXT NOT NULL,
    session_id TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT 'Video',
    quality TEXT NOT NULL DEFAULT 'best',
    resume_time REAL NOT NULL DEFAULT 0,
    duration REAL NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, source_url)
  )`);
  return db;
}

export interface PlayerHistoryEntry {
  sourceUrl: string;
  sessionId: string;
  title: string;
  quality: string;
  resumeTime: number;
  duration: number;
}

export function savePlayerProgress(
  userId: number,
  input: {
    sourceUrl: string;
    sessionId?: string;
    title?: string;
    quality?: string;
    resumeTime: number;
    duration?: number;
    reset?: boolean;
  }
) {
  const sourceUrl = input.sourceUrl.trim().slice(0, 2048);
  if (!sourceUrl) return;
  const resumeTime = Number.isFinite(input.resumeTime) && input.resumeTime >= 0 ? input.resumeTime : 0;
  const duration = Number.isFinite(input.duration) && (input.duration ?? 0) > 0 ? Number(input.duration) : 0;
  const sessionId = typeof input.sessionId === "string" ? input.sessionId.slice(0, 64) : "";
  const title = typeof input.title === "string" && input.title.trim() ? input.title.trim().slice(0, 300) : "Video";
  const quality = typeof input.quality === "string" && input.quality.trim() ? input.quality.trim().slice(0, 24) : "best";
  const allowZero = input.reset ? 1 : 0;
  ensurePlayerHistoryTable().prepare(`INSERT INTO player_history
    (user_id, source_url, session_id, title, quality, resume_time, duration, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(user_id, source_url) DO UPDATE SET
      session_id = CASE WHEN excluded.session_id != '' THEN excluded.session_id ELSE player_history.session_id END,
      title = CASE WHEN excluded.title != '' AND excluded.title != 'Video' THEN excluded.title ELSE player_history.title END,
      quality = CASE WHEN excluded.quality != '' THEN excluded.quality ELSE player_history.quality END,
      resume_time = CASE WHEN ? = 1 OR excluded.resume_time > 0 THEN excluded.resume_time ELSE player_history.resume_time END,
      duration = CASE WHEN excluded.duration > 0 THEN excluded.duration ELSE player_history.duration END,
      updated_at = datetime('now')`)
    .run(userId, sourceUrl, sessionId, title, quality, resumeTime, duration, allowZero);
}

export function getPlayerHistoryMap(userId: number): Map<string, PlayerHistoryEntry> {
  const rows = ensurePlayerHistoryTable().prepare(`SELECT source_url, session_id, title, quality, resume_time, duration
    FROM player_history WHERE user_id = ?`).all(userId) as Array<{
    source_url: string;
    session_id: string;
    title: string;
    quality: string;
    resume_time: number;
    duration: number;
  }>;
  return new Map(
    rows.map((row) => [
      row.source_url,
      {
        sourceUrl: row.source_url,
        sessionId: row.session_id,
        title: row.title,
        quality: row.quality,
        resumeTime: Number(row.resume_time) || 0,
        duration: Number(row.duration) || 0,
      },
    ])
  );
}

export function appendConversationMessage(input: {
  userId: number;
  sessionId: string;
  role: "user" | "assistant";
  content: string;
  title: string;
  mode: string;
  artifacts?: SkillGuiArtifact[];
  rpCharacterId?: string;
}) {
  const db = ensureRpCharacterSessionColumn(ensureMessageArtifactsColumn());
  const artifactsJson = JSON.stringify((input.artifacts ?? []).slice(-40));
  const save = db.transaction(() => {
    db.prepare(`INSERT INTO chat_sessions (id, user_id, title, mode, mode_isolated, rp_character_id, updated_at)
      VALUES (?, ?, ?, ?, 1, ?, datetime('now'))
      ON CONFLICT(user_id, id) DO UPDATE SET title = excluded.title,
      rp_character_id = COALESCE(chat_sessions.rp_character_id, excluded.rp_character_id), updated_at = excluded.updated_at
      WHERE chat_sessions.mode = excluded.mode AND chat_sessions.mode_isolated = 1`)
      .run(input.sessionId, input.userId, input.title, input.mode, input.rpCharacterId ?? null);
    const session = db.prepare("SELECT mode, mode_isolated, rp_character_id FROM chat_sessions WHERE user_id = ? AND id = ?")
      .get(input.userId, input.sessionId) as { mode: string; mode_isolated: number; rp_character_id: string | null } | undefined;
    if (!session || session.mode !== input.mode || !session.mode_isolated) {
      throw new Error("This conversation belongs to another mode. Start a new chat in this mode to keep its context separate.");
    }
    if (input.mode === "rp" && session.rp_character_id !== (input.rpCharacterId ?? null)) throw new Error("This RP conversation is already bound to a different character. Start a new RP chat to switch characters.");
    const info = db.prepare(`INSERT INTO chat_messages (user_id, session_id, role, content, artifacts_json)
      VALUES (?, ?, ?, ?, ?)`).run(input.userId, input.sessionId, input.role, input.content, artifactsJson);
    return Number(info.lastInsertRowid);
  });
  return save();
}

export function getConversationHistory(userId: number, sessionId: string, mode: string, limit = 16) {
  const rows = getDatabase().prepare(`SELECT role, content FROM (
    SELECT m.id, m.role, m.content FROM chat_messages m JOIN chat_sessions s ON s.user_id = m.user_id AND s.id = m.session_id
    WHERE m.user_id = ? AND m.session_id = ? AND s.mode = ? AND s.mode_isolated = 1 ORDER BY m.id DESC LIMIT ?
  ) ORDER BY id ASC`).all(userId, sessionId, mode, limit) as { role: "user" | "assistant"; content: string }[];
  return rows;
}

export function listConversations(userId: number) {
  return ensureRpCharacterSessionColumn().prepare(`SELECT s.id, s.title, s.mode, s.mode_isolated, s.rp_character_id, s.updated_at,
      (SELECT content FROM chat_messages m WHERE m.user_id = s.user_id AND m.session_id = s.id
        ORDER BY m.id DESC LIMIT 1) AS last_message
    FROM chat_sessions s WHERE s.user_id = ? ORDER BY s.updated_at DESC LIMIT 50`)
    .all(userId) as { id: string; title: string; mode: string; mode_isolated: number; rp_character_id: string | null; updated_at: string; last_message: string | null }[];
}

export function getConversationSession(userId: number, sessionId: string) {
  return ensureRpCharacterSessionColumn().prepare("SELECT id, mode, mode_isolated, rp_character_id FROM chat_sessions WHERE user_id = ? AND id = ?")
    .get(userId, sessionId) as { id: string; mode: string; mode_isolated: number; rp_character_id: string | null } | undefined;
}

function rpCharacterDb() {
  const db = getDatabase();
  db.exec(`CREATE TABLE IF NOT EXISTS rp_characters (
    id TEXT NOT NULL, user_id INTEGER NOT NULL, name TEXT NOT NULL, tagline TEXT NOT NULL DEFAULT '',
    persona TEXT NOT NULL, image_url TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')), archived INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, id)
  )`);
  const columns = db.prepare("PRAGMA table_info(rp_characters)").all() as { name: string }[];
  if (!columns.some((column) => column.name === "archived")) db.exec("ALTER TABLE rp_characters ADD COLUMN archived INTEGER NOT NULL DEFAULT 0");
  return db;
}

function mapRpCharacter(row: Record<string, unknown>): RpCharacter {
  return { id: String(row.id), name: String(row.name), tagline: String(row.tagline ?? ""), persona: String(row.persona), imageUrl: String(row.image_url ?? ""), createdAt: String(row.created_at), updatedAt: String(row.updated_at) };
}

export function listRpCharacters(userId: number): RpCharacter[] {
  return (rpCharacterDb().prepare("SELECT * FROM rp_characters WHERE user_id = ? AND archived = 0 ORDER BY updated_at DESC").all(userId) as Record<string, unknown>[]).map(mapRpCharacter);
}

export function getRpCharacter(userId: number, id: string): RpCharacter | undefined {
  const row = rpCharacterDb().prepare("SELECT * FROM rp_characters WHERE user_id = ? AND id = ?").get(userId, id) as Record<string, unknown> | undefined;
  return row ? mapRpCharacter(row) : undefined;
}

export function saveRpCharacter(userId: number, input: Omit<RpCharacter, "createdAt" | "updatedAt">) {
  rpCharacterDb().prepare(`INSERT INTO rp_characters (id, user_id, name, tagline, persona, image_url)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, id) DO UPDATE SET name=excluded.name, tagline=excluded.tagline,
    persona=excluded.persona, image_url=excluded.image_url, archived=0, updated_at=datetime('now')`)
    .run(input.id, userId, input.name, input.tagline, input.persona, input.imageUrl);
  return getRpCharacter(userId, input.id)!;
}

export function deleteRpCharacter(userId: number, id: string) {
  rpCharacterDb().prepare("UPDATE rp_characters SET archived = 1, updated_at = datetime('now') WHERE user_id = ? AND id = ?").run(userId, id);
}

function ensureAgentTaskStatesTable() {
  const db = getDatabase();
  // Dev hot reload can keep the SQLite connection alive across module changes,
  // so the original getDatabase() initializer may have run before this table existed.
  db.exec(`CREATE TABLE IF NOT EXISTS agent_task_states (
    user_id INTEGER NOT NULL,
    session_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('running', 'working', 'completed', 'interrupted')),
    detail TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, session_id),
    FOREIGN KEY (user_id, session_id) REFERENCES chat_sessions(user_id, id) ON DELETE CASCADE
  )`);
  return db;
}

export function setAgentTaskState(userId: number, sessionId: string, status: AgentTaskStatus, detail = "") {
  ensureAgentTaskStatesTable().prepare(`INSERT INTO agent_task_states (user_id, session_id, status, detail, updated_at)
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(user_id, session_id) DO UPDATE SET status = excluded.status, detail = excluded.detail, updated_at = datetime('now')`)
    .run(userId, sessionId, status, detail.slice(0, 500));
}

export function getAgentTaskState(userId: number, sessionId: string): AgentTaskState | undefined {
  const row = ensureAgentTaskStatesTable().prepare(`SELECT status, detail, updated_at FROM agent_task_states WHERE user_id = ? AND session_id = ?`)
    .get(userId, sessionId) as { status: AgentTaskStatus; detail: string; updated_at: string } | undefined;
  if (!row) return undefined;
  const updatedAt = new Date(`${row.updated_at.replace(" ", "T")}Z`);
  if (["running", "working"].includes(row.status) && Date.now() - updatedAt.getTime() > 45_000) {
    setAgentTaskState(userId, sessionId, "interrupted", "Dione stopped before marking this task complete.");
    return { status: "interrupted", updatedAt: new Date().toISOString(), detail: "Dione stopped before marking this task complete." };
  }
  return { status: row.status, updatedAt: updatedAt.toISOString(), ...(row.detail ? { detail: row.detail } : {}) };
}

export function saveChessGameState(userId: number, sessionId: string, state: ChessStoredState) {
  ensureChessGameStatesTable().prepare(`INSERT INTO chess_game_states
    (user_id, session_id, game_id, fen, moves_json, mood, skill_level, evaluation, active, status, summary, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(user_id, session_id) DO UPDATE SET game_id = excluded.game_id, fen = excluded.fen,
    moves_json = excluded.moves_json, mood = excluded.mood, skill_level = excluded.skill_level,
    evaluation = excluded.evaluation, active = excluded.active, status = excluded.status,
    summary = excluded.summary, updated_at = datetime('now')`)
    .run(userId, sessionId, state.gameId, state.fen, JSON.stringify(state.moves.slice(-300)), state.mood, state.skillLevel, state.evaluation ?? null, state.active ? 1 : 0, state.status ?? "ongoing", state.summary ?? null);
}

export function getChessGameState(userId: number, sessionId: string): ChessStoredState | undefined {
  const row = ensureChessGameStatesTable().prepare(`SELECT game_id, fen, moves_json, mood, skill_level, evaluation, active, status, summary
    FROM chess_game_states WHERE user_id = ? AND session_id = ?`)
    .get(userId, sessionId) as { game_id: string; fen: string; moves_json: string; mood: string; skill_level: number; evaluation: string | null; active: number; status: string; summary: string | null } | undefined;
  if (!row) return undefined;
  let moves: string[] = [];
  try {
    const parsed = JSON.parse(row.moves_json);
    if (Array.isArray(parsed)) moves = parsed.filter((move): move is string => typeof move === "string").slice(-300);
  } catch { /* A malformed move list does not hide the saved position. */ }
  return { gameId: row.game_id, fen: row.fen, moves, mood: row.mood, skillLevel: row.skill_level, ...(row.evaluation ? { evaluation: row.evaluation } : {}), active: row.active === 1, status: row.status, ...(row.summary ? { summary: row.summary } : {}) };
}

export function getConversationMessages(userId: number, sessionId: string) {
  const rows = ensureMessageArtifactsColumn().prepare(`SELECT id, role, content, artifacts_json, created_at FROM chat_messages
    WHERE user_id = ? AND session_id = ? ORDER BY id ASC LIMIT 200`)
    .all(userId, sessionId) as { id: number; role: "user" | "assistant"; content: string; artifacts_json?: string; created_at: string }[];
  return rows.map((row) => {
    let artifacts: SkillGuiArtifact[] | undefined;
    if (row.artifacts_json && row.artifacts_json !== "[]") {
      try {
        const parsed = JSON.parse(row.artifacts_json);
        if (Array.isArray(parsed) && parsed.length) artifacts = parsed as SkillGuiArtifact[];
      } catch {
        // Ignore malformed artifacts_json while preserving message text
      }
    }
    return {
      id: row.id,
      role: row.role,
      content: row.content,
      created_at: row.created_at,
      ...(artifacts ? { artifacts } : {}),
    };
  });
}

export function removeRepliesAfterLatestUser(userId: number, sessionId: string) {
  getDatabase().prepare(`DELETE FROM chat_messages WHERE user_id = ? AND session_id = ?
    AND id > COALESCE((SELECT MAX(id) FROM chat_messages WHERE user_id = ? AND session_id = ? AND role = 'user'), 0)`)
    .run(userId, sessionId, userId, sessionId);
}

function toMemory(row: Record<string, unknown>): LongTermMemory {
  return {
    id: Number(row.id),
    entity: String(row.entity),
    attribute: String(row.attribute),
    value: String(row.value),
    content: String(row.content),
    category: String(row.category),
    importance: Number(row.importance),
  };
}

export function saveLongTermMemory(userId: number, mode: MemoryMode, input: Omit<LongTermMemory, "id">, rpCharacterId = "") {
  const scopedCharId = mode === "rp" ? rpCharacterId.trim() : "";
  const db = getDatabase();
  const save = db.transaction(() => {
    db.prepare(`INSERT INTO long_term_memories
      (user_id, mode, rp_character_id, entity, attribute, value, content, category, importance)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, mode, rp_character_id, entity, attribute) DO UPDATE SET
        value = excluded.value, content = excluded.content, category = excluded.category,
        importance = excluded.importance, updated_at = datetime('now')`)
      .run(userId, mode, scopedCharId, input.entity, input.attribute, input.value, input.content, input.category, input.importance);
    const memory = db.prepare(`SELECT * FROM long_term_memories
      WHERE user_id = ? AND mode = ? AND rp_character_id = ? AND entity = ? COLLATE NOCASE AND attribute = ? COLLATE NOCASE`)
      .get(userId, mode, scopedCharId, input.entity, input.attribute) as Record<string, unknown>;
    db.prepare("DELETE FROM long_term_memory_fts WHERE memory_id = ? AND user_id = ?")
      .run(String(memory.id), String(userId));
    db.prepare(`INSERT INTO long_term_memory_fts
      (memory_id, user_id, entity, attribute, value, content, category)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(String(memory.id), String(userId), input.entity, input.attribute, input.value, input.content, input.category);
    return toMemory(memory);
  });
  return save();
}

function ftsQuery(query: string) {
  const words = query.match(/[\p{L}\p{N}_-]+/gu)?.slice(0, 12) ?? [];
  return words.map((word) => `"${word.replaceAll('"', '""')}"*`).join(" OR ");
}

export function searchLongTermMemories(userId: number, query: string, mode: string, limit = 5, rpCharacterId = "") {
  const scopedCharId = mode === "rp" ? rpCharacterId.trim() : "";
  const db = getDatabase();
  const term = ftsQuery(query);
  const boundedLimit = Math.max(1, Math.min(12, limit));
  const candidateLimit = Math.min(48, boundedLimit * 4);
  let ranked: LongTermMemory[] = [];
  if (term) {
    try {
      const rows = db.prepare(`SELECT m.*, bm25(long_term_memory_fts, 0, 0, 2, 1.5, 1.2, 1, 0.7) AS rank
        FROM long_term_memory_fts f JOIN long_term_memories m ON m.id = CAST(f.memory_id AS INTEGER)
        WHERE long_term_memory_fts MATCH ? AND f.user_id = ? AND m.mode = ? AND m.rp_character_id = ?
        ORDER BY rank, m.importance DESC, m.updated_at DESC LIMIT ?`)
        .all(term, String(userId), mode, scopedCharId, candidateLimit) as Record<string, unknown>[];
      ranked = rows.map(toMemory);
    } catch {
      // Exact EAV lookup below remains available if FTS syntax is rejected by SQLite.
    }
  }

  if (ranked.length < limit) {
    const words = query.match(/[\p{L}\p{N}_-]{3,}/gu)?.slice(0, 8) ?? [];
    if (words.length && ranked.length < candidateLimit) {
      const predicates = words.map(() => "(entity LIKE ? OR attribute LIKE ? OR value LIKE ? OR content LIKE ?)").join(" OR ");
      const params = words.flatMap((word) => {
        const like = `%${word.replace(/[\\%_]/g, "\\$&")}%`;
        return [like, like, like, like];
      });
      const rows = db.prepare(`SELECT * FROM long_term_memories WHERE user_id = ? AND mode = ? AND rp_character_id = ? AND (${predicates})
        ORDER BY importance DESC, updated_at DESC LIMIT ?`).all(userId, mode, scopedCharId, ...params, candidateLimit * 2) as Record<string, unknown>[];
      const seen = new Set(ranked.map((memory) => memory.id));
      ranked.push(...rows.map(toMemory).filter((memory) => !seen.has(memory.id)).slice(0, candidateLimit - ranked.length));
    }
  }
  return ranked.map(memoryForContext).filter((memory): memory is LongTermMemory => Boolean(memory)).slice(0, boundedLimit);
}

export function listLongTermMemories(userId: number, mode: string, limit = 15, rpCharacterId = ""): LongTermMemory[] {
  const c = mode === "rp" ? rpCharacterId.trim() : "";
  const rows = getDatabase().prepare("SELECT * FROM long_term_memories WHERE user_id = ? AND mode = ? AND rp_character_id = ? ORDER BY importance DESC, updated_at DESC LIMIT ?").all(userId, mode, c, Math.max(1, Math.min(50, limit))) as Record<string, unknown>[];
  return rows.map(toMemory).map(memoryForContext).filter((m): m is LongTermMemory => Boolean(m));
}

export function deleteLongTermMemory(userId: number, mode: string, memoryId: number, rpCharacterId = ""): boolean {
  const c = mode === "rp" ? rpCharacterId.trim() : "";
  const db = getDatabase();
  return db.transaction(() => { const r = db.prepare("DELETE FROM long_term_memories WHERE id = ? AND user_id = ? AND mode = ? AND rp_character_id = ?").run(memoryId, userId, mode, c); if (r.changes > 0) db.prepare("DELETE FROM long_term_memory_fts WHERE memory_id = ? AND user_id = ?").run(String(memoryId), String(userId)); return r.changes > 0; })();
}

export function searchPastConversationMessages(userId: number, query: string, currentSessionId: string, mode: string, limit = 4, rpCharacterId = "") {
  const scopedCharId = mode === "rp" ? rpCharacterId.trim() : "";
  const term = ftsQuery(query);
  if (!term) return [];
  const boundedLimit = Math.max(1, Math.min(12, limit));
  try {
    const rows = getDatabase().prepare(`SELECT m.role, m.content, s.title, s.id AS session_id,
        bm25(chat_message_fts, 0, 0, 0, 0, 1) AS rank
      FROM chat_message_fts f
      JOIN chat_messages m ON m.id = CAST(f.message_id AS INTEGER)
      JOIN chat_sessions s ON s.user_id = m.user_id AND s.id = m.session_id
      WHERE chat_message_fts MATCH ? AND f.user_id = ? AND f.session_id != ? AND s.mode = ? AND s.mode_isolated = 1 AND (? != 'rp' OR COALESCE(s.rp_character_id, '') = ?)
      ORDER BY rank LIMIT ?`)
      .all(term, String(userId), currentSessionId, mode, mode, scopedCharId, boundedLimit * 5) as {
        role: "user" | "assistant";
        content: string;
        title: string;
        session_id: string;
      }[];
    const seen = new Set<string>();
    return rows.flatMap((row) => {
      const content = memorySafeText(row.content, 700);
      const dedupeKey = `${row.session_id}:${row.role}:${content.toLocaleLowerCase()}`;
      if (!hasUsefulMemoryText(content) || seen.has(dedupeKey)) return [];
      seen.add(dedupeKey);
      return [{ ...row, title: memorySafeText(row.title, 120) || "Earlier chat", content }];
    }).slice(0, boundedLimit);
  } catch {
    return [];
  }
}

export function searchOtherModeContext(userId: number, query: string, mode: string, limit = 4) {
  const term = ftsQuery(query);
  const db = getDatabase();
  const boundedLimit = Math.max(1, Math.min(8, limit));
  const results: { source: string; content: string; title?: string }[] = [];
  if (term) {
    try {
      const rows = db.prepare(`SELECT m.role, m.content, s.title, s.mode, s.mode_isolated FROM chat_message_fts f
        JOIN chat_messages m ON m.id = CAST(f.message_id AS INTEGER)
        JOIN chat_sessions s ON s.user_id = m.user_id AND s.id = m.session_id
        WHERE chat_message_fts MATCH ? AND f.user_id = ? AND s.mode != ?
        ORDER BY bm25(chat_message_fts, 0, 0, 0, 0, 1) LIMIT ?`)
        .all(term, String(userId), mode, boundedLimit * 5) as { role: string; content: string; title: string; mode: string; mode_isolated: number }[];
      results.push(...rows.flatMap((row) => {
        const content = memorySafeText(row.content, 600);
        if (!hasUsefulMemoryText(content)) return [];
        const source = row.mode_isolated === 1 ? `${row.mode} chat (${row.role})` : `legacy shared chat (${row.role})`;
        return [{ source, content, title: memorySafeText(row.title, 120) }];
      }));
    } catch { /* FTS can reject malformed queries; memories may still match. */ }
  }
  const memories = searchLongTermMemories(userId, query, "shared", limit);
  results.push(...memories.map((memory) => ({ source: "legacy shared memory", content: memory.content.slice(0, 600) })));
  for (const otherMode of ["rp", "coding", "agentic", "live", "chess"] as const) {
    if (otherMode === mode || results.length >= boundedLimit * 2) continue;
    results.push(...searchLongTermMemories(userId, query, otherMode, boundedLimit).map((memory) => ({ source: `${otherMode} memory`, content: memory.content.slice(0, 600) })));
  }
  const seen = new Set<string>();
  return results.filter((result) => {
    const key = result.content.toLocaleLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, boundedLimit * 2);
}
