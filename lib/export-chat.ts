export interface ExportableSearchItem {
  title?: string;
  url?: string;
  imageUrl?: string;
  thumbnailUrl?: string;
  snippet?: string;
}

export interface ExportableSearch {
  kind?: string;
  query?: string;
  results?: ExportableSearchItem[];
}

export interface ExportableFile {
  filename?: string;
  name?: string;
  size?: number;
}

export interface ExportableMessage {
  id?: string;
  role: string;
  content?: string;
  createdAt?: string | number | Date;
  timestamp?: string | number | Date;
  searches?: ExportableSearch[];
  files?: ExportableFile[];
  attachments?: ExportableFile[];
}

export interface ExportableChatSession {
  id?: string;
  title?: string;
  mode?: string;
  rpCharacterName?: string;
  messages?: ExportableMessage[];
}

function formatTime(raw?: string | number | Date) {
  if (!raw) return "";
  const date = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function slugify(value: string) {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "chat";
}

function cleanLabel(raw?: string) {
  return (raw || "Link").replace(/[\[\]\r\n]+/g, " ").trim();
}

export function buildChatMarkdown(session: ExportableChatSession): string {
  const title = (session.title || "").trim() || "Dione AI Chat";
  const mode = (session.mode || "chat").toUpperCase();
  const assistantLabel = session.rpCharacterName?.trim() || "Dione AI";
  const exportedAt = formatTime(new Date());

  const lines: string[] = [
    `# ${title}`,
    "",
    `- **Mode:** ${mode}`,
  ];
  if (session.rpCharacterName?.trim()) {
    lines.push(`- **Character:** ${session.rpCharacterName.trim()}`);
  }
  lines.push(`- **Messages:** ${session.messages?.length ?? 0}`);
  lines.push(`- **Exported:** ${exportedAt}`);
  lines.push("", "---", "");

  for (const msg of session.messages ?? []) {
    const isUser = msg.role === "user";
    const speaker = isUser ? "You" : msg.role === "system" ? "System" : assistantLabel;
    const when = formatTime(msg.createdAt ?? msg.timestamp);
    lines.push(`### ${speaker}${when ? ` · ${when}` : ""}`, "");

    const body = (msg.content || "").trim();
    if (body) {
      lines.push(body, "");
    }

    const files = msg.files?.length ? msg.files : msg.attachments ?? [];
    if (files.length > 0) {
      lines.push("**Attachments:**");
      for (const file of files) {
        const name = file.filename || file.name || "file";
        lines.push(`- ${name}`);
      }
      lines.push("");
    }

    const searches = msg.searches ?? [];
    const linkLines: string[] = [];
    for (const search of searches) {
      const results = search.results ?? [];
      for (const item of results.slice(0, 10)) {
        const href = (search.kind === "images" ? item.imageUrl || item.url : item.url || item.imageUrl) || "";
        if (!href) continue;
        const label = cleanLabel(item.title || search.query || href);
        linkLines.push(`- [${label}](${href})`);
      }
    }
    if (linkLines.length > 0) {
      lines.push("**Sources & Links:**", ...linkLines, "");
    }

    lines.push("---", "");
  }

  return lines.join("\n").trimEnd() + "\n";
}

export function downloadChatMarkdown(session: ExportableChatSession) {
  const markdown = buildChatMarkdown(session);
  const dateStamp = new Date().toISOString().slice(0, 10);
  const filename = `hina-${slugify(session.title || session.rpCharacterName || "chat")}-${dateStamp}.md`;

  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
