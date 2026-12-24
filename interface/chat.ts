export type ChatMode = "rp" | "coding" | "agentic" | "live" | "chess";

export interface ModeOption {
  id: ChatMode;
  label: string;
  tagline: string;
  description: string;
  accentColor: string;
  badgeClass: string;
}

export type MessageRole = "user" | "assistant" | "system";

export interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  mode?: ChatMode;
  internal?: boolean;
  activity?: ChatToolActivity[];
  activityFeed?: ChatActivityFeedItem[];
  activityStatus?: string;
  progressMessages?: string[];
  searches?: ChatSearchResults[];
  skillArtifacts?: SkillGuiArtifact[];
  modelContext?: string;
  hideInChessRoom?: boolean;
}

export type SkillGuiArtifact = {
  kind: "image" | "video" | "player" | "site" | "link" | "download" | "file" | "html" | "jsx" | "chess_board" | "chess_move" | "terminal" | "diff" | "file_tree" | "permission_request" | "yt_feed";
  url?: string;
  content?: string;
  tree?: SkillJsxNode;
  runId?: string;
  requestId?: string;
  label?: string;
  description?: string;
  filename?: string;
  mimeType?: string;
  size?: number;
  fileId?: string;
  height?: number;
  sessionId?: string;
  sourceUrl?: string;
  quality?: string;
  resumeTime?: number;
  duration?: number;
  feed?: string;
  uciMove?: string;
  fen?: string;
  gameId?: string;
  moves?: string[];
  mood?: string;
  skillLevel?: number;
  waitingForHina?: boolean;
  active?: boolean;
  evaluation?: string;
  engineError?: string;
  summary?: string;
  gameStatus?: string;
  pendingUserMove?: string;
  fenBeforePending?: string;
  command?: string;
  exitCode?: number;
  durationMs?: number;
  stdoutPreview?: string;
  stderrPreview?: string;
  truncated?: boolean;
  totalLines?: number;
  logPath?: string;
  changedFiles?: string[];
  path?: string;
  state?: "modified" | "added" | "deleted" | "original" | "exported";
  diff?: string;
  files?: string[];
  permissionId?: string;
  action?: string;
  risk?: "low" | "medium" | "high";
  scope?: "once" | "session";
  commandOrPath?: string;
};

export interface UploadedChatFile {
  id: string;
  filename: string;
  size: number;
  mimeType: string;
  url: string;
}

export type SkillJsxNode = {
  type: "div" | "section" | "article" | "h1" | "h2" | "h3" | "p" | "span" | "strong" | "em" | "small" | "ul" | "ol" | "li" | "label" | "button" | "input" | "textarea" | "img" | "chart";
  props?: {
    name?: string;
    value?: string;
    placeholder?: string;
    src?: string;
    alt?: string;
    layout?: "row" | "grid" | "stack";
    type?: "text" | "email" | "number" | "range" | "submit" | "button";
    rows?: number;
    min?: number;
    max?: number;
    step?: number;
    chartType?: "bar" | "line" | "area";
    labels?: string[];
    values?: number[];
    xLabel?: string;
    yLabel?: string;
    highlightField?: string;
    disabled?: boolean;
    required?: boolean;
  };
  children?: Array<string | SkillJsxNode>;
};

export interface ChatToolActivity {
  id: string;
  tool: string;
  label: string;
  status: "running" | "complete" | "error";
}

export interface ChatActivityFeedItem {
  id: string;
  kind: "progress" | "tool";
  tool?: string;
  label: string;
  status?: "running" | "complete" | "error";
  startedAt?: number;
  elapsedMs?: number;
}

export interface ChatSearchResult {
  id?: string;
  title: string;
  url: string;
  content: string;
  imageUrl?: string;
  thumbnailUrl?: string;
  source?: string;
  provider?: string;
  providerId?: string;
  attribution?: string;
  photographer?: string;
  license?: string;
  licenseUrl?: string;
  publishedDate?: string;
  width?: number;
  height?: number;
  mimeType?: string;
  perceptualHash?: string;
  score?: number;
  scoreBreakdown?: {
    semantic: number;
    imageQuality: number;
    resolution: number;
    composition: number;
    sourceReliability: number;
    feedbackAdjustment?: number;
  };
  rankDebug?: {
    semanticMethod: "clip" | "lexical_intent" | "hybrid";
    clipScore?: number;
    subjectCoverage: number;
    intentAlignment: number;
    exclusionPenalty: number;
    sharpnessMeasured: boolean;
    sharpnessVariance?: number;
    dimensionsVerified: boolean;
    feedbackAdjustment: number;
  };
}

export interface ChatSearchProviderStatus {
  id: string;
  name: string;
  configured: boolean;
  ok: boolean;
  count: number;
  durationMs: number;
  error?: string;
}

export interface ChatSearchResults {
  query: string;
  kind: "web" | "images";
  provider: string;
  answer?: string;
  searchId?: string;
  page?: number;
  hasMore?: boolean;
  savedIds?: string[];
  providerStats?: ChatSearchProviderStatus[];
  spec?: {
    subject: string;
    category: string;
    style: string[];
    visualAttributes: string[];
    orientation?: "tall" | "wide" | "square";
  };
  results: ChatSearchResult[];
}

export type ChatStreamEvent =
  | { type: "task_state"; status: "running" | "working" | "completed" | "interrupted"; detail?: string }
  | { type: "status"; message: string }
  | { type: "assistant_progress"; message: string }
  | { type: "tool_start"; id: string; tool: string; label: string }
  | { type: "tool_result"; id: string; tool: string; label: string; status: "complete" | "error"; search?: ChatSearchResults }
  | { type: "vision_action"; action: "open" | "save" | "reject"; searchId: string; resultId: string; index: number; title?: string }
  | { type: "permission_request"; id: string; title: string; action: string; commandOrPath: string; risk: "low" | "medium" | "high"; scope: "once" | "session" }
  | { type: "skill_artifact"; artifact: SkillGuiArtifact }
  | { type: "done"; response: string }
  | { type: "error"; error: string };

export interface ChatSession {
  id: string;
  title: string;
  updatedAt: string;
  mode: ChatMode;
  modeIsolated?: boolean;
  rpCharacterId?: string;
  rpCharacterName?: string;
  rpCharacterImageUrl?: string;
  taskState?: { status: "running" | "working" | "completed" | "interrupted"; updatedAt: string; detail?: string };
  chessState?: SkillGuiArtifact;
  messages: Message[];
}

export type ArtifactKind = "youtube" | "image" | "download" | "link";

export interface ExtractedArtifact {
  url: string;
  label: string;
  kind: ArtifactKind;
  isSameDomain: boolean;
  hostname: string;
  filename: string;
  youtubeId?: string;
}
