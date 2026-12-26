import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { promisify } from "node:util";
import type { ChatStreamEvent, SkillGuiArtifact, SkillJsxNode } from "@/interface/chat";
import { inputDirectory, isUploadedFileId, type UploadedInputFile } from "@/lib/files/user-input";
import { skillOutputDirectory } from "@/lib/files/user-output";

export type SkillMode = "rp" | "coding" | "agentic" | "live" | "chess" | "all";
export type SkillFunction = { name: string; description: string; details: string; signature: string; parameters: Record<string, unknown> };
export type SkillSummary = {
  id: string;
  name: string;
  description: string;
  mode: SkillMode;
  directory: string;
  executable: boolean;
  functions: SkillFunction[];
};

const skillsDirectory = () => path.join(process.cwd(), "skills");
const validModes = new Set<SkillMode>(["rp", "coding", "agentic", "live", "chess", "all"]);
const validSkillId = /^[a-z0-9][a-z0-9-]{0,63}$/;
const validFunctionName = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;
const guiEventPrefix = "\x1eHINA_GUI_EVENT ";
const jsxElementTypes = new Set(["div", "section", "article", "h1", "h2", "h3", "p", "span", "strong", "em", "small", "ul", "ol", "li", "label", "button", "input", "textarea", "img", "chart"]);
const execFileAsync = promisify(execFile);
type SkillFunctionContract = { signature?: string; parameters?: Record<string, unknown>; docstring?: string };
type SkillContractCache = Map<string, { mtimeMs: number; size: number; markdownMtimeMs: number; markdownSize: number; bridgeMtimeMs: number; contracts: Record<string, SkillFunctionContract> }>;
type SkillRegistryRuntime = typeof globalThis & { __hinaSkillContractCache?: SkillContractCache };
const skillContractCache = ((globalThis as SkillRegistryRuntime).__hinaSkillContractCache ??= new Map());

type ActiveSkillRun = { ownerId?: number; child: ChildProcessWithoutNullStreams; pending: Set<string> };
type SkillsRuntime = typeof globalThis & { __hinaInteractiveSkillRuns?: Map<string, ActiveSkillRun> };
const interactiveRuns = ((globalThis as SkillsRuntime).__hinaInteractiveSkillRuns ??= new Map<string, ActiveSkillRun>());

function killSkillProcess(child: ChildProcessWithoutNullStreams, signal: NodeJS.Signals = "SIGKILL") {
  if (process.platform !== "win32" && child.pid) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch { /* Fall back to the direct child if its process group is unavailable. */ }
  }
  child.kill(signal);
}

function normalizeJsxNode(value: unknown, budget: { nodes: number }, depth = 0): SkillJsxNode | string | null {
  if (typeof value === "string") return value.length <= 2000 ? value : null;
  if (!value || typeof value !== "object" || Array.isArray(value) || depth > 12) return null;
  budget.nodes += 1;
  if (budget.nodes > 200) return null;
  const node = value as Record<string, unknown>;
  if (typeof node.type !== "string" || !jsxElementTypes.has(node.type)) return null;
  const propsInput = node.props && typeof node.props === "object" && !Array.isArray(node.props) ? node.props as Record<string, unknown> : {};
  const props: NonNullable<SkillJsxNode["props"]> = {};
  for (const key of ["name", "value", "placeholder", "alt"] as const) {
    const current = propsInput[key];
    if (typeof current === "string" && current.length <= 500) props[key] = current;
  }
  for (const key of ["min", "max", "step"] as const) {
    const current = propsInput[key];
    if (typeof current === "number" && Number.isFinite(current) && Math.abs(current) <= 1_000_000 && (key !== "step" || current > 0)) props[key] = current;
  }
  if (typeof propsInput.src === "string" && propsInput.src.length <= 4096) {
    try {
      const source = new URL(propsInput.src);
      if (source.protocol === "https:" || source.protocol === "http:") props.src = source.href;
    } catch { /* Invalid image URLs are omitted from the safe JSX tree. */ }
  }
  if (propsInput.layout === "row" || propsInput.layout === "grid" || propsInput.layout === "stack") props.layout = propsInput.layout;
  if (["text", "email", "number", "range", "submit", "button"].includes(String(propsInput.type))) props.type = propsInput.type as NonNullable<typeof props.type>;
  if (propsInput.chartType === "bar" || propsInput.chartType === "line" || propsInput.chartType === "area") props.chartType = propsInput.chartType;
  if (Array.isArray(propsInput.labels) && propsInput.labels.length <= 32 && propsInput.labels.every((label) => typeof label === "string" && label.length <= 48)) props.labels = propsInput.labels as string[];
  if (Array.isArray(propsInput.values) && propsInput.values.length <= 32 && propsInput.values.every((value) => typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1_000_000)) props.values = propsInput.values as number[];
  for (const key of ["xLabel", "yLabel", "highlightField"] as const) {
    const current = propsInput[key];
    if (typeof current === "string" && current.length <= 80) props[key] = current;
  }
  if (typeof propsInput.rows === "number" && Number.isInteger(propsInput.rows)) props.rows = Math.max(2, Math.min(8, propsInput.rows));
  if (typeof propsInput.disabled === "boolean") props.disabled = propsInput.disabled;
  if (typeof propsInput.required === "boolean") props.required = propsInput.required;
  const children: NonNullable<SkillJsxNode["children"]> = [];
  if (node.children !== undefined) {
    if (!Array.isArray(node.children) || node.children.length > 60) return null;
    for (const child of node.children) {
      const normalized = typeof child === "string" ? (child.length <= 2000 ? child : null) : normalizeJsxNode(child, budget, depth + 1);
      if (normalized === null) return null;
      children.push(normalized);
    }
  }
  if (node.type === "chart" && (!props.chartType || !props.labels?.length || !props.values?.length || props.labels.length !== props.values.length)) return null;
  return { type: node.type as SkillJsxNode["type"], ...(Object.keys(props).length ? { props } : {}), ...(children.length ? { children } : {}) };
}

function normalizeGuiEvent(raw: unknown): ChatStreamEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const event = raw as Record<string, unknown>;
  if (event.kind === "progress" && typeof event.message === "string") {
    const message = event.message.trim().slice(0, 500);
    return message ? { type: "assistant_progress", message } : null;
  }
  if (event.kind !== "artifact" || !event.artifact || typeof event.artifact !== "object") return null;
  const item = event.artifact as Record<string, unknown>;
  const kinds = new Set(["image", "video", "player", "site", "link", "download", "file", "html", "jsx", "chess_board", "chess_move", "terminal", "diff", "file_tree", "permission_request", "yt_feed"]);
  if (typeof item.kind !== "string" || !kinds.has(item.kind)) return null;
  const kind = item.kind as SkillGuiArtifact["kind"];
  let url: string | undefined;
  let content: string | undefined;
  let tree: SkillGuiArtifact["tree"] | undefined;
  let runId: string | undefined;
  let requestId: string | undefined;
  if (kind === "yt_feed") {
    const f = typeof item.feed === "string" ? item.feed.trim().toLowerCase() : "recommended";
    return {
      type: "skill_artifact",
      artifact: {
        kind: "yt_feed",
        feed: ["recommended", "subs", "history", "watchlater", "liked"].includes(f) ? f : "recommended",
        ...(typeof item.label === "string" && item.label.trim() ? { label: item.label.trim().slice(0, 120) } : {}),
      },
    };
  } else if (kind === "terminal") {
    if (typeof item.command !== "string" || typeof item.exitCode !== "number" || typeof item.durationMs !== "number") return null;
  } else if (kind === "diff") {
    if (typeof item.path !== "string" || typeof item.diff !== "string" || item.diff.length > 100_000) return null;
  } else if (kind === "file_tree") {
    if (!Array.isArray(item.files) || !item.files.every((file) => typeof file === "string" && file.length <= 500)) return null;
  } else if (kind === "permission_request") {
    if (typeof item.permissionId !== "string" || !/^[a-f0-9-]{16,80}$/i.test(item.permissionId) || typeof item.action !== "string" || !["low", "medium", "high"].includes(String(item.risk))) return null;
  } else if (kind === "html") {
    if (typeof item.content !== "string" || item.content.length > 50_000) return null;
    content = item.content;
  } else if (kind === "jsx") {
    const normalized = normalizeJsxNode(item.tree, { nodes: 0 });
    if (!normalized || typeof item.runId !== "string" || !/^[a-f0-9]{32}$/.test(item.runId) || typeof item.requestId !== "string" || !/^[a-f0-9]{32}$/.test(item.requestId)) return null;
    if (typeof normalized === "string") return null;
    tree = normalized;
    runId = item.runId;
    requestId = item.requestId;
  } else if (kind === "chess_move" || kind === "chess_board") {
    if (typeof item.fen !== "string" || item.fen.length > 120) return null;
    if (typeof item.gameId !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(item.gameId)) return null;
    if (kind === "chess_move" && (typeof item.uciMove !== "string" || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(item.uciMove))) return null;
    if (kind === "chess_board" && item.uciMove !== undefined) return null;
    if (kind === "chess_board" && (typeof item.mood !== "string" || typeof item.skillLevel !== "number")) return null;
  } else {
    if (typeof item.url !== "string") return null;
    url = item.url.trim().slice(0, 4096);
    if (!url || (url.startsWith("/") ? url.startsWith("//") : !/^https?:\/\//i.test(url))) return null;
    if (kind === "player" && (typeof item.sessionId !== "string" || !/^[a-f0-9]{32}$/.test(item.sessionId))) return null;
  }
  const artifact: SkillGuiArtifact = {
    kind,
    ...(url ? { url } : {}),
    ...(content !== undefined ? { content } : {}),
    ...(tree ? { tree, runId, requestId } : {}),
    ...(typeof item.label === "string" && item.label.trim() ? { label: item.label.trim().slice(0, 500) } : {}),
    ...(typeof item.description === "string" && item.description.trim() ? { description: item.description.trim().slice(0, 1000) } : {}),
    ...(typeof item.filename === "string" && item.filename.trim() ? { filename: item.filename.trim().slice(0, 255) } : {}),
    ...(typeof item.mimeType === "string" && item.mimeType.trim() ? { mimeType: item.mimeType.trim().slice(0, 120) } : {}),
    ...(typeof item.height === "number" && Number.isFinite(item.height) ? { height: Math.max(160, Math.min(760, Math.round(item.height))) } : {}),
    ...(kind === "player" && typeof item.sessionId === "string" && /^[a-f0-9]{32}$/.test(item.sessionId) ? { sessionId: item.sessionId } : {}),
    ...(kind === "player" && typeof item.sourceUrl === "string" && /^https?:\/\//i.test(item.sourceUrl.trim()) ? { sourceUrl: item.sourceUrl.trim().slice(0, 2048) } : {}),
    ...(kind === "player" && typeof item.quality === "string" && item.quality.trim() ? { quality: item.quality.trim().slice(0, 24) } : {}),
    ...(kind === "player" && typeof item.resumeTime === "number" && Number.isFinite(item.resumeTime) && item.resumeTime >= 0 ? { resumeTime: item.resumeTime } : {}),
    ...(kind === "player" && typeof item.duration === "number" && Number.isFinite(item.duration) && item.duration > 0 ? { duration: item.duration } : {}),
    ...(typeof item.uciMove === "string" ? { uciMove: item.uciMove } : {}),
    ...(typeof item.fen === "string" ? { fen: item.fen } : {}),
    ...(typeof item.gameId === "string" ? { gameId: item.gameId } : {}),
    ...(Array.isArray(item.moves) && item.moves.every((move) => typeof move === "string" && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move)) ? { moves: item.moves.slice(-200) as string[] } : {}),
    ...(typeof item.mood === "string" && item.mood.trim() ? { mood: item.mood.trim().slice(0, 40) } : {}),
    ...(typeof item.skillLevel === "number" && Number.isInteger(item.skillLevel) ? { skillLevel: Math.max(0, Math.min(20, item.skillLevel)) } : {}),
    ...(typeof item.waitingForHina === "boolean" ? { waitingForHina: item.waitingForHina } : {}),
    ...(typeof item.active === "boolean" ? { active: item.active } : {}),
    ...(typeof item.evaluation === "string" && item.evaluation.trim() ? { evaluation: item.evaluation.trim().slice(0, 24) } : {}),
    ...(typeof item.engineError === "string" && item.engineError.trim() ? { engineError: item.engineError.trim().slice(0, 500) } : {}),
    ...(typeof item.summary === "string" && item.summary.trim() ? { summary: item.summary.trim().slice(0, 1500) } : {}),
    ...(kind === "terminal" ? {
      command: String(item.command).slice(0, 4000), exitCode: Math.trunc(Number(item.exitCode)), durationMs: Math.max(0, Math.min(3_600_000, Math.round(Number(item.durationMs)))),
      stdoutPreview: typeof item.stdoutPreview === "string" ? item.stdoutPreview.slice(0, 12_000) : "", stderrPreview: typeof item.stderrPreview === "string" ? item.stderrPreview.slice(0, 6000) : "",
      truncated: item.truncated === true, totalLines: typeof item.totalLines === "number" ? Math.max(0, Math.trunc(item.totalLines)) : 0,
      logPath: typeof item.logPath === "string" && /^logs\/[A-Za-z0-9_.-]+$/.test(item.logPath) ? item.logPath : "",
      changedFiles: Array.isArray(item.changedFiles) ? item.changedFiles.filter((file): file is string => typeof file === "string").slice(0, 100).map((file) => file.slice(0, 500)) : [],
    } : {}),
    ...(kind === "diff" ? { path: String(item.path).slice(0, 1000), diff: String(item.diff).slice(0, 100_000), state: ["modified", "added", "deleted", "original", "exported"].includes(String(item.state)) ? item.state as SkillGuiArtifact["state"] : "modified" } : {}),
    ...(kind === "file_tree" ? { files: (item.files as string[]).slice(0, 500).map((file) => file.slice(0, 500)) } : {}),
    ...(kind === "permission_request" ? { permissionId: String(item.permissionId), action: String(item.action).slice(0, 300), commandOrPath: typeof item.commandOrPath === "string" ? item.commandOrPath.slice(0, 2000) : "", risk: item.risk as SkillGuiArtifact["risk"], scope: item.scope === "session" ? "session" : "once" } : {}),
    ...(typeof item.gameStatus === "string" && item.gameStatus.trim() ? { gameStatus: item.gameStatus.trim().slice(0, 40) } : {}),
  };
  return { type: "skill_artifact", artifact };
}

async function readFunctionContracts(directory: string, scriptPath: string): Promise<Record<string, SkillFunctionContract>> {
  const bridgePath = path.join(skillsDirectory(), "bridge.py");
  const markdownPath = path.join(path.dirname(scriptPath), "skill.md");
  const [stat, markdownStat, bridgeStat] = await Promise.all([fs.stat(scriptPath), fs.stat(markdownPath), fs.stat(bridgePath)]);
  const cached = skillContractCache.get(directory);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size && cached.markdownMtimeMs === markdownStat.mtimeMs && cached.markdownSize === markdownStat.size && cached.bridgeMtimeMs === bridgeStat.mtimeMs) return cached.contracts;

  const projectPython = path.join(process.cwd(), ".venv", "bin", "python");
  const pythonExecutable = existsSync(projectPython) ? projectPython : "python3";
  try {
    const { stdout } = await execFileAsync(pythonExecutable, [bridgePath, "--describe", directory], {
      cwd: skillsDirectory(),
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin", NODE_ENV: process.env.NODE_ENV ?? "production", PYTHONIOENCODING: "utf-8" },
      timeout: 8000,
      maxBuffer: 1024 * 1024,
    });
    const rawStdout = String(stdout);
    const payload = JSON.parse(rawStdout) as { ok?: boolean; functions?: Record<string, SkillFunctionContract> };
    const contracts = payload.ok && payload.functions && typeof payload.functions === "object" ? payload.functions : {};
    skillContractCache.set(directory, { mtimeMs: stat.mtimeMs, size: stat.size, markdownMtimeMs: markdownStat.mtimeMs, markdownSize: markdownStat.size, bridgeMtimeMs: bridgeStat.mtimeMs, contracts });
    return contracts;
  } catch {
    const contracts = {};
    skillContractCache.set(directory, { mtimeMs: stat.mtimeMs, size: stat.size, markdownMtimeMs: markdownStat.mtimeMs, markdownSize: markdownStat.size, bridgeMtimeMs: bridgeStat.mtimeMs, contracts });
    return contracts;
  }
}

function parseSkill(directory: string, markdown: string, executable: boolean, contracts: Record<string, SkillFunctionContract> = {}): SkillSummary | null {
  const frontMatter = markdown.match(/^---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!frontMatter) return null;
  const metadata = Object.fromEntries(frontMatter[1].split(/\r?\n/).flatMap((line) => {
    const match = line.match(/^([a-zA-Z]+):\s*(.*?)\s*$/);
    return match ? [[match[1], match[2].replace(/^(\")(.*)\1$/, "$2")]] : [];
  }));
  if (!validSkillId.test(directory)) return null;
  const mode = (metadata.mode || "all") as SkillMode;
  if (!validModes.has(mode)) return null;

  const body = markdown.slice(frontMatter[0].length).trim();
  const functionsByName = new Map<string, SkillFunction>();
  // Skill folders can declare their callable Python functions either in the
  // frontmatter list (the current format) or with explicit Markdown headings.
  const listedFunctionBlock = frontMatter[1]
    .match(/(?:^|\r?\n)functions:[ \t]*\r?\n((?:[ \t]+-[ \t]*[a-zA-Z][a-zA-Z0-9_]*[ \t]*(?:\r?\n|$))*)/)?.[1] ?? "";
  const listedFunctions = listedFunctionBlock.matchAll(/^\s*-\s*([a-zA-Z][a-zA-Z0-9_]*)\s*$/gm);
  for (const match of listedFunctions) {
    const name = match[1];
    const contract = contracts[name];
    if (executable && !contract) continue;
    functionsByName.set(name, {
      name,
      description: `Call ${name} in the ${directory} skill.`,
      details: `Declared in the ${directory}/skill.md frontmatter. Read the skill instructions before calling it.`,
      signature: contract?.signature ?? `${name}()`,
      parameters: contract?.parameters ?? { type: "object", properties: {}, additionalProperties: false },
    });
  }
  const headings = [...body.matchAll(/^##\s+Function:\s*([a-zA-Z][a-zA-Z0-9_]*)\s*$/gm)];
  headings.forEach((heading, index) => {
    const start = heading.index! + heading[0].length;
    const end = headings[index + 1]?.index ?? body.length;
    const details = body.slice(start, end).trim();
    const contract = contracts[heading[1]];
    if (executable && !contract) return;
    const description = contract?.docstring || details.split(/\r?\n\s*\r?\n/)[0]?.trim() || `Call ${heading[1]} in the ${directory} skill.`;
    functionsByName.set(heading[1], {
      name: heading[1],
      description,
      details: details.slice(0, 2000),
      signature: contract?.signature ?? `${heading[1]}()`,
      parameters: contract?.parameters ?? { type: "object", properties: {}, additionalProperties: false },
    });
  });
  return {
    id: directory,
    name: metadata.name || directory,
    description: metadata.description || "Specialized workflow instructions.",
    mode,
    directory,
    executable,
    functions: [...functionsByName.values()],
  };
}

async function readRegistry(): Promise<SkillSummary[]> {
  try {
    const directories = await fs.readdir(skillsDirectory(), { withFileTypes: true });
    const entries = await Promise.all(directories.filter((entry) => entry.isDirectory() && validSkillId.test(entry.name)).map(async (entry) => {
      const folder = path.join(skillsDirectory(), entry.name);
      const markdownPath = path.join(folder, "skill.md");
      try {
        const scriptPath = path.join(folder, "skill.py");
        const [markdown, pythonStat] = await Promise.all([fs.readFile(markdownPath, "utf8"), fs.stat(scriptPath).catch(() => null)]);
        const contracts = pythonStat?.isFile() ? await readFunctionContracts(entry.name, scriptPath) : {};
        return parseSkill(entry.name, markdown, Boolean(pythonStat?.isFile()), contracts);
      } catch {
        return null;
      }
    }));
    return entries.filter((entry): entry is SkillSummary => Boolean(entry));
  } catch {
    return [];
  }
}

function includesMode(skill: SkillSummary, mode: Exclude<SkillMode, "all">) {
  return skill.mode === "all" || skill.mode === mode;
}

export async function getSkillRegistry(mode?: Exclude<SkillMode, "all">): Promise<SkillSummary[]> {
  const registry = await readRegistry();
  return mode ? registry.filter((skill) => includesMode(skill, mode)) : registry;
}

export async function getModeSkills(_mode: Exclude<SkillMode, "all">): Promise<SkillSummary[]> {
  void _mode;
  return getSkillRegistry();
}

export async function getExecutableSkills(_mode: Exclude<SkillMode, "all">) {
  void _mode;
  return (await getSkillRegistry()).filter((skill) => skill.executable && skill.functions.length > 0);
}

export async function loadModeSkill(_mode: Exclude<SkillMode, "all">, skillId: string) {
  const skill = (await getSkillRegistry()).find((entry) => entry.id === skillId);
  if (!skill) return null;
  const markdown = await fs.readFile(path.join(skillsDirectory(), skill.directory, "skill.md"), "utf8");
  const frontMatter = markdown.match(/^---\s*\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/);
  return { ...skill, instructions: markdown.slice(frontMatter?.[0].length ?? 0).trim() };
}

export async function runSkillFunction(
  mode: Exclude<SkillMode, "all">,
  skillId: string,
  functionName: string,
  args: unknown,
  onEvent?: (event: ChatStreamEvent) => void,
  playerStoragePath = "",
  interactionOwnerId?: number,
  inputFiles: UploadedInputFile[] = [],
  sessionId = "",
  sandboxSettings?: { sandboxNetworkPolicy?: "off" | "ask" | "allow"; hostReadonlyPaths?: string[]; permissionMode?: "ask" | "allow"; allowHostReadonlyPaths?: boolean; allowDestructiveReset?: boolean },
  signal?: AbortSignal,
): Promise<string> {
  if (signal?.aborted) return JSON.stringify({ ok: false, error: "Skill cancelled." });
  const skills = await getExecutableSkills(mode);
  const skill = skills.find((entry) => entry.id === skillId && entry.functions.some((fn) => fn.name === functionName));
  if (!skill || !validFunctionName.test(functionName)) return JSON.stringify({ ok: false, error: "That skill function is not registered for this mode." });
  const inputJson = JSON.stringify(args ?? {});
  if (inputJson.length > 10_000) return JSON.stringify({ ok: false, error: "Skill arguments must be 10,000 characters or fewer." });
  let outputDirectory = "";
  if (interactionOwnerId !== undefined) {
    try {
      outputDirectory = skillOutputDirectory(interactionOwnerId, skillId);
      await fs.mkdir(outputDirectory, { recursive: true, mode: 0o700 });
      await fs.chmod(outputDirectory, 0o700).catch(() => undefined);
    } catch {
      return JSON.stringify({ ok: false, error: "The skill output folder could not be prepared." });
    }
  }

  const safeSessionId = /^[\w-]{1,100}$/.test(sessionId) ? sessionId : "unscoped";
  const sessionBase = interactionOwnerId !== undefined ? skillOutputDirectory(interactionOwnerId, "manage-files") : "";
  const sessionDirectory = skillId === "manage-files" || skillId === "youtube-learn" ? path.join(sessionBase, "sessions", safeSessionId) : "";

  // Each conversation gets a durable working copy. Never overwrite an existing
  // session copy: Dione may already have edited it in an earlier turn.
  if (skillId === "manage-files" && interactionOwnerId !== undefined && inputFiles.length) {
    try {
      const uploadsDirectory = path.join(sessionDirectory, "uploads");
      const ownedInputDirectory = path.resolve(inputDirectory(interactionOwnerId));
      await fs.mkdir(uploadsDirectory, { recursive: true, mode: 0o700 });
      await fs.chmod(uploadsDirectory, 0o700).catch(() => undefined);
      for (const file of inputFiles) {
        if (!isUploadedFileId(file.id)) continue;
        const safeFilename = path.basename(file.filename.replaceAll("\\", "/"));
        if (!safeFilename || safeFilename === "." || safeFilename === "..") continue;
        const destination = path.join(uploadsDirectory, `${file.id}--${safeFilename}`);
        if (existsSync(destination)) continue;
        const sourcePath = path.resolve(file.storagePath);
        if (sourcePath.startsWith(`${ownedInputDirectory}${path.sep}`) && existsSync(sourcePath)) {
          await fs.copyFile(sourcePath, destination);
          continue;
        }
        const legacyCopy = path.join(outputDirectory, "uploads", `${file.id}--${safeFilename}`);
        const legacyInfo = await fs.lstat(legacyCopy).catch(() => null);
        if (legacyInfo?.isFile() && !legacyInfo.isSymbolicLink()) {
          await fs.copyFile(legacyCopy, destination);
          continue;
        }
        const sessionRoots = path.join(outputDirectory, "sessions");
        const sessions = await fs.readdir(sessionRoots, { withFileTypes: true }).catch(() => []);
        let archivedCopy = "";
        for (const entry of sessions) {
          if (!entry.isDirectory() || entry.name === safeSessionId) continue;
          const candidate = path.join(sessionRoots, entry.name, "uploads", `${file.id}--${safeFilename}`);
          const info = await fs.lstat(candidate).catch(() => null);
          if (info?.isFile() && !info.isSymbolicLink()) {
            archivedCopy = candidate;
            break;
          }
        }
        if (archivedCopy) await fs.copyFile(archivedCopy, destination);
      }
    } catch {
      return JSON.stringify({ ok: false, error: "The conversation files could not be staged in its manage-files workspace." });
    }
  }

  return new Promise((resolve) => {
    const runId = randomUUID().replaceAll("-", "");
    const projectPython = path.join(process.cwd(), ".venv", "bin", "python");
    const pythonExecutable = existsSync(projectPython) ? projectPython : "python3";
    const needsPlayerRuntime = skillId === "player" || skillId === "music-videos";
    const sessionEnv = sessionDirectory ? { HINA_SESSION_DIR: sessionDirectory } : {};
    const inputFilesEnv = interactionOwnerId !== undefined && skillId === "manage-files" ? {
      HINA_INPUT_DIR: inputDirectory(interactionOwnerId),
      HINA_SESSION_DIR: sessionDirectory,
      HINA_SESSION_FILE_REFS_JSON: JSON.stringify(inputFiles.filter((file) => isUploadedFileId(file.id)).map(({ id, filename, size, mimeType }) => ({
        id,
        filename: path.basename(filename.replaceAll("\\", "/")),
        size,
        mimeType,
        path: path.join(inputDirectory(interactionOwnerId), `${id}--${path.basename(filename.replaceAll("\\", "/"))}`),
      }))),
    } : interactionOwnerId !== undefined && skillId === "vision-ocr" ? {
      HINA_OCR_FILES_JSON: JSON.stringify(inputFiles
        .flatMap((file) => {
          if (!isUploadedFileId(file.id)) return [];
          const filename = path.basename(file.filename.replaceAll("\\", "/"));
          const extension = path.extname(filename).toLowerCase();
          const extensionMime: Record<string, string> = {
            ".avif": "image/avif", ".bmp": "image/bmp", ".gif": "image/gif", ".jpeg": "image/jpeg",
            ".jpg": "image/jpeg", ".png": "image/png", ".tif": "image/tiff", ".tiff": "image/tiff", ".webp": "image/webp",
          };
          const mimeType = file.mimeType.toLowerCase().startsWith("image/") ? file.mimeType : extensionMime[extension];
          return mimeType ? [{ id: file.id, filename, size: file.size, mimeType, path: file.storagePath }] : [];
        })),
    } : {};
    const playerDesktopEnv = needsPlayerRuntime ? {
      HOME: process.env.HOME ?? os.homedir(),
      ...(process.env.XDG_CONFIG_HOME ? { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME } : {}),
      ...(process.env.XDG_RUNTIME_DIR ? { XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR } : {}),
      ...(process.env.DBUS_SESSION_BUS_ADDRESS ? { DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS } : {}),
    } : {};
    const child = spawn(pythonExecutable, [path.join(skillsDirectory(), "bridge.py"), skill.id, functionName], {
      cwd: path.join(skillsDirectory(), skill.directory),
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin", NODE_ENV: process.env.NODE_ENV ?? "production", PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1", HINA_SKILL_ID: skill.id, ...(outputDirectory ? { HINA_OUTPUT_DIR: outputDirectory } : {}), ...(process.env.STOCKFISH_PATH ? { STOCKFISH_PATH: process.env.STOCKFISH_PATH } : {}), ...playerDesktopEnv, ...(needsPlayerRuntime && playerStoragePath ? { HINA_PLAYER_STORAGE_PATH: playerStoragePath } : {}), ...sessionEnv, ...(skill.id === "manage-files" ? { HINA_SANDBOX_NETWORK_POLICY: sandboxSettings?.sandboxNetworkPolicy ?? "allow", ...(sandboxSettings?.allowDestructiveReset ? { HINA_ALLOW_DESTRUCTIVE_RESET: "1" } : {}), ...((sandboxSettings?.permissionMode === "allow" || sandboxSettings?.allowHostReadonlyPaths) && sandboxSettings.hostReadonlyPaths?.length ? { HINA_HOST_READONLY_PATHS_JSON: JSON.stringify(sandboxSettings.hostReadonlyPaths) } : {}) } : {}), ...inputFilesEnv },
      stdio: "pipe",
      shell: false,
      detached: process.platform !== "win32",
    });
    let abortKillTimer: ReturnType<typeof setTimeout> | undefined;
    const abortSkill = () => {
      killSkillProcess(child, "SIGTERM");
      abortKillTimer = setTimeout(() => killSkillProcess(child), 1_500);
      abortKillTimer.unref();
    };
    signal?.addEventListener("abort", abortSkill, { once: true });
    if (signal?.aborted) abortSkill();
    const activeRun: ActiveSkillRun = { ownerId: interactionOwnerId, child, pending: new Set() };
    interactiveRuns.set(runId, activeRun);
    let stdout = "";
    let stderr = "";
    let outputBuffer = "";
    let outputSize = 0;
    let timedOut = false;
    let oversized = false;
    const skillArguments = args && typeof args === "object" && !Array.isArray(args) ? args as Record<string, unknown> : {};
    const requestedShellTimeout = Number(skillArguments.timeout_seconds ?? 180);
    const shellTimeoutSeconds = Number.isFinite(requestedShellTimeout) ? Math.max(1, Math.min(300, Math.trunc(requestedShellTimeout))) : 180;
    const baseTimeoutMs = skillId === "player" && functionName === "play_video"
      ? 20_000
      : skillId === "youtube-learn"
        ? 300_000
      : skillId === "manage-files" && functionName === "run_shell"
        ? shellTimeoutSeconds * 1_000 + 245_000
        : skillId === "manage-files"
          ? 30_000
          : skillId === "vision-ocr"
            ? 45_000
            : 10_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const armTimeout = (delay: number) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timedOut = true;
        killSkillProcess(child);
      }, delay);
      timer.unref();
    };
    armTimeout(baseTimeoutMs);
    const consumeLine = (line: string) => {
      if (line.startsWith(guiEventPrefix)) {
        try {
          const raw = JSON.parse(line.slice(guiEventPrefix.length)) as Record<string, unknown>;
          const rawArtifact = raw?.artifact && typeof raw.artifact === "object" ? raw.artifact as Record<string, unknown> : null;
          const event = normalizeGuiEvent({ ...raw, artifact: rawArtifact ? { ...rawArtifact, runId } : rawArtifact });
          if (event) {
            if (event.type === "skill_artifact" && event.artifact.kind === "jsx" && event.artifact.requestId) {
              activeRun.pending.add(event.artifact.requestId);
              armTimeout(300_000);
            }
            try { onEvent?.(event); } catch { /* A disconnected UI should not fail the skill call. */ }
          }
        } catch { /* Ignore malformed UI events; the skill result still completes. */ }
        return;
      }
      stdout += `${line}\n`;
      if (stdout.length > 100_000) {
        oversized = true;
        killSkillProcess(child);
      }
    };
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      outputSize += chunk.length;
      if (outputSize > 100_000) {
        oversized = true;
        killSkillProcess(child);
        return;
      }
      outputBuffer += chunk;
      let newline = outputBuffer.indexOf("\n");
      while (newline >= 0) {
        consumeLine(outputBuffer.slice(0, newline).replace(/\r$/, ""));
        outputBuffer = outputBuffer.slice(newline + 1);
        newline = outputBuffer.indexOf("\n");
      }
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr = (stderr + chunk).slice(-4000); });
    child.on("error", (error) => {
      if (timer) clearTimeout(timer);
      if (abortKillTimer) clearTimeout(abortKillTimer);
      signal?.removeEventListener("abort", abortSkill);
      interactiveRuns.delete(runId);
      resolve(JSON.stringify({ ok: false, error: `Could not start the Python skill bridge: ${error.message}` }));
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      if (abortKillTimer) clearTimeout(abortKillTimer);
      signal?.removeEventListener("abort", abortSkill);
      interactiveRuns.delete(runId);
      if (outputBuffer) consumeLine(outputBuffer);
      if (signal?.aborted) return resolve(JSON.stringify({ ok: false, error: "Skill cancelled." }));
      if (timedOut) return resolve(JSON.stringify({ ok: false, error: "Skill timed out while waiting for completion or an interactive response." }));
      if (oversized) return resolve(JSON.stringify({ ok: false, error: "Skill output exceeded 100 KB." }));
      if (code !== 0) return resolve(JSON.stringify({ ok: false, error: stderr.trim().slice(0, 1000) || `Skill bridge exited with code ${code}.` }));
      try {
        resolve(JSON.stringify(JSON.parse(stdout)));
      } catch {
        resolve(JSON.stringify({ ok: false, error: "Skill bridge did not return valid JSON." }));
      }
    });
    child.stdin.write(`${inputJson}\n`);
  });
}

export function submitSkillInteraction(runId: string, requestId: string, userId: number, value: unknown): boolean {
  if (!/^[a-f0-9]{32}$/.test(runId) || !/^[a-f0-9]{32}$/.test(requestId)) return false;
  const run = interactiveRuns.get(runId);
  if (!run || run.ownerId !== userId || !run.pending.has(requestId)) return false;
  let encoded: string;
  try {
    encoded = JSON.stringify(value);
  } catch {
    return false;
  }
  if (encoded.length > 10_000) return false;
  run.pending.delete(requestId);
  run.child.stdin.write(`${JSON.stringify({ requestId, value })}\n`);
  return true;
}
