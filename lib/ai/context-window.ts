export type HistoryMessage = {
  role: "user" | "assistant";
  content: string;
};

const FAKE_JSON_TOOL_RE = /\{\s*"ok"\s*:\s*(?:true|false)\s*,\s*"skill"\s*:[\s\S]*?\}\s*/g;
const FAKE_CALL_PLACEHOLDER_RE = /\[func_name\d*\([\s\S]*?\)\]/gi;
const FAKE_SKILL_BLOCK_RE = /```[a-z]*\s*\n?\s*skill_[a-z0-9_]+\([\s\S]*?```/gi;
const STOPPED_RE = /^\s*stopped by you\.?\s*$/i;

export function scrubHistoryNoise(content: string): string {
  if (!content) return "";
  if (STOPPED_RE.test(content)) return "";
  let clean = content
    .replace(FAKE_JSON_TOOL_RE, "")
    .replace(FAKE_SKILL_BLOCK_RE, "")
    .replace(FAKE_CALL_PLACEHOLDER_RE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return clean;
}

function compactLine(text: string, maxLen = 140): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > maxLen ? `${flat.slice(0, maxLen - 1)}…` : flat;
}

export function buildContextSummary(messages: HistoryMessage[], maxChars = 1100): string {
  const cleaned = messages
    .map((m) => ({ role: m.role, content: scrubHistoryNoise(m.content) }))
    .filter((m) => m.content.length > 0);
  if (!cleaned.length) return "";

  const lines: string[] = [];
  let used = 0;
  for (const m of cleaned.slice(-24)) {
    const tag = m.role === "user" ? "User" : "Dione";
    const line = `- ${tag}: ${compactLine(m.content, m.role === "user" ? 130 : 160)}`;
    if (used + line.length + 1 > maxChars) break;
    lines.push(line);
    used += line.length + 1;
  }
  return lines.join("\n");
}

export function buildManagedHistory<T extends HistoryMessage>(
  history: T[],
  maxChars = 12000,
  maxMessages = 16,
  keepRecent = 8,
): T[] {
  // 1. Scrub polluted echoes / fake tool calls / stopped runs
  const cleaned = history
    .map((m) => ({ ...m, content: scrubHistoryNoise(m.content) }))
    .filter((m) => m.content.length > 0)
    .slice(-maxMessages);

  if (!cleaned.length) return [];

  // 2. If short enough, just trim to budget
  const totalChars = cleaned.reduce((sum, m) => sum + m.content.length, 0);
  if (cleaned.length <= keepRecent && totalChars <= maxChars) {
    return cleaned;
  }

  // 3. Split into older (summarized) + recent (verbatim)
  const splitIdx = Math.max(0, cleaned.length - keepRecent);
  const older = cleaned.slice(0, splitIdx);
  const recent = cleaned.slice(splitIdx);

  const summaryBudget = Math.min(1200, Math.floor(maxChars * 0.2));
  const summaryText = buildContextSummary(older, summaryBudget);
  const recentBudget = maxChars - (summaryText ? summaryText.length + 60 : 0);

  const fittedRecent: T[] = [];
  let used = 0;
  for (const m of [...recent].reverse()) {
    const rem = recentBudget - used;
    if (rem <= 0) break;
    const content = m.content.length > rem ? m.content.slice(-rem) : m.content;
    fittedRecent.push({ ...m, content });
    used += content.length;
  }
  fittedRecent.reverse();

  if (!summaryText) return fittedRecent;

  const summaryMsg = {
    ...(cleaned[0] as T),
    role: "user" as const,
    content: `[Earlier Context Summary — older turns compacted to keep context clean]\n${summaryText}`,
  };
  return [summaryMsg, ...fittedRecent];
}
