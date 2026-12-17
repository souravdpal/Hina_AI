export type ImageCategory =
  | "portrait"
  | "candid"
  | "photoshoot"
  | "professional"
  | "event"
  | "editorial"
  | "lifestyle"
  | "nature"
  | "architecture"
  | "product"
  | "artwork"
  | "general";

export type ImageOrientation = "tall" | "wide" | "square";

export type VisionIntentAction =
  | "search"
  | "paginate"
  | "refine"
  | "open_result"
  | "save_result"
  | "reject_result";

export interface ImageQuerySpec {
  action: VisionIntentAction;
  subject: string;
  subjectIdentity: string;
  category: ImageCategory;
  visualAttributes: string[];
  style: string[];
  orientation?: ImageOrientation;
  minimumWidth: number;
  minimumHeight: number;
  resultCount: number;
  exclusions: string[];
  queries: string[];
  selectedResultId?: string;
  targetIndex?: number;
  preferredSources?: string[];
  rawRequest?: string;
  resolvedFromHistory?: boolean;
}

export interface VisionScoreBreakdown {
  semantic: number;
  imageQuality: number;
  resolution: number;
  composition: number;
  sourceReliability: number;
  feedbackAdjustment?: number;
}

export interface VisionRankDebug {
  semanticMethod: "clip" | "lexical_intent" | "hybrid";
  clipScore?: number;
  subjectCoverage: number;
  intentAlignment: number;
  exclusionPenalty: number;
  sharpnessMeasured: boolean;
  sharpnessVariance?: number;
  dimensionsVerified: boolean;
  feedbackAdjustment: number;
}

export interface VisionImageResult {
  id: string;
  title: string;
  url: string;
  content: string;
  imageUrl: string;
  thumbnailUrl?: string;
  source?: string;
  provider?: string;
  providerId?: string;
  attribution?: string;
  photographer?: string;
  publishedDate?: string;
  width?: number;
  height?: number;
  mimeType?: string;
  byteLength?: number;
  license?: string;
  licenseUrl?: string;
  score?: number;
  scoreBreakdown?: VisionScoreBreakdown;
  rankDebug?: VisionRankDebug;
  perceptualHash?: string;
  sharpnessVariance?: number;
  sharpnessScore?: number;
  clipScore?: number;
  validated?: boolean;
  validationNotes?: string[];
}

export interface VisionProviderStatus {
  id: string;
  name: string;
  configured: boolean;
  ok: boolean;
  count: number;
  durationMs: number;
  error?: string;
}

export interface VisionSearchDiagnostics {
  queries: string[];
  providers: VisionProviderStatus[];
  candidateCount: number;
  validatedCount: number;
  deduplicatedCount: number;
  rejectedCount: number;
  rejectedReasons: Record<string, number>;
  cacheHit: boolean;
  clipEnabled: boolean;
  sharpnessProbeCount: number;
}

export interface VisionSearchSession {
  id: string;
  userId: number;
  conversationId: string;
  messageId?: number;
  query: string;
  spec: ImageQuerySpec;
  results: VisionImageResult[];
  page: number;
  hasMore: boolean;
  provider?: string;
  diagnostics?: VisionSearchDiagnostics;
  createdAt: string;
}

export type VisionFeedbackAction = "opened" | "saved" | "rejected" | "refined";

export interface VisionFeedbackProfile {
  resultScores: Map<string, number>;
  rejectedResultIds: Set<string>;
  rejectedHashes: Set<string>;
  rejectedDomains: Set<string>;
  preferredCategories: Map<string, number>;
  preferredStyles: Map<string, number>;
  preferredDomains: Map<string, number>;
  savedIds: Set<string>;
}

export interface VisionSearchOptions {
  conversationId?: string;
  previous?: VisionSearchSession;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  excludeResultIds?: string[];
  page?: number;
  actionOverride?: VisionIntentAction;
  validateBytes?: boolean;
  clipScoring?: boolean;
  weights?: Partial<VisionRankingWeights>;
}

export interface VisionRankingWeights {
  semantic: number;
  imageQuality: number;
  resolution: number;
  composition: number;
  sourceReliability: number;
}

export interface VisionSavedImage {
  userId: number;
  resultId: string;
  searchId?: string;
  conversationId?: string;
  result: VisionImageResult;
  createdAt: string;
}
