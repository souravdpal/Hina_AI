import { copyFile, lstat, mkdir, readFile, readdir, realpath, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { skillOutputDirectory } from "@/lib/files/user-output";

const safeSession = (value: string) => /^[\w-]{1,100}$/.test(value);
const safeRelative = (value: string) => {
  const normalized = value.replaceAll("\\", "/");
  return Boolean(normalized && !normalized.startsWith("/") && !/^[A-Za-z]:/.test(normalized) && normalized.split("/").every((part) => part && part !== "." && part !== ".."));
};
const within = (root: string, target: string) => {
  const relative = path.relative(root, target);
  return Boolean(relative && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
};

async function safeFilePath(base: string, target: string) {
  if (!within(base, target)) return null;
  const relative = path.relative(base, target).split(path.sep);
  let current = base;
  try {
    const baseInfo = await lstat(base);
    if (!baseInfo.isDirectory() || baseInfo.isSymbolicLink()) return null;
    for (let index = 0; index < relative.length; index++) {
      current = path.join(current, relative[index]);
      const info = await lstat(current);
      if (info.isSymbolicLink()) return null;
      if (index < relative.length - 1 && !info.isDirectory()) return null;
      if (index === relative.length - 1 && !info.isFile()) return null;
    }
    const realBase = await realpath(base);
    const realTarget = await realpath(target);
    return within(realBase, realTarget) ? { path: realTarget, info: await stat(realTarget) } : null;
  } catch { return null; }
}

async function ensureSafeDirectories(base: string, parent: string) {
  if (parent !== base && !within(base, parent)) return false;
  const relative = parent === base ? [] : path.relative(base, parent).split(path.sep);
  let current = base;
  try {
    const baseInfo = await lstat(base);
    if (!baseInfo.isDirectory() || baseInfo.isSymbolicLink()) return false;
    for (const part of relative) {
      current = path.join(current, part);
      await mkdir(current, { mode: 0o700 }).catch(() => undefined);
      const info = await lstat(current);
      if (!info.isDirectory() || info.isSymbolicLink()) return false;
    }
    return true;
  } catch { return false; }
}

async function workspaceRoot(userId: number, sessionId: string) {
  if (!safeSession(sessionId)) return null;
  try {
    const output = path.resolve(skillOutputDirectory(userId, "manage-files"));
    await mkdir(output, { recursive: true, mode: 0o700 });
    const outputInfo = await lstat(output);
    if (!outputInfo.isDirectory() || outputInfo.isSymbolicLink()) return null;
    const expected = path.join(output, "sessions", sessionId);
    if (!(await ensureSafeDirectories(output, expected))) return null;
    const root = await realpath(expected);
    for (const name of ["input_copies", "project", "exports", "logs", ".pylib", "meta", "uploads"]) {
      const target = path.join(root, name);
      const info = await lstat(target).catch(() => null);
      if (info?.isSymbolicLink()) await unlink(target);
      else if (info && !info.isDirectory()) return null;
      if (!info || info.isSymbolicLink()) await mkdir(target, { mode: 0o700 });
    }
    const manifest = path.join(root, ".hina_manifest.json");
    const manifestInfo = await lstat(manifest).catch(() => null);
    if (manifestInfo?.isSymbolicLink()) await unlink(manifest);
    else if (manifestInfo && !manifestInfo.isFile()) return null;
    if (!manifestInfo || manifestInfo.isSymbolicLink()) await writeFile(manifest, JSON.stringify({ version: 1, files: {}, updatedAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
    const baseline = path.join(root, "meta", "baseline.json");
    const baselineInfo = await lstat(baseline).catch(() => null);
    if (baselineInfo?.isSymbolicLink()) await unlink(baseline);
    else if (baselineInfo && !baselineInfo.isFile()) return null;
    if (!baselineInfo || baselineInfo.isSymbolicLink()) await writeFile(baseline, JSON.stringify({ version: 1, directories: ["input_copies", "project", "exports", "logs", ".pylib", "meta", "uploads"], createdAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
    return root === expected ? root : null;
  } catch { return null; }
}

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in to view the workspace." }, { status: 401 });
  const query = new URL(request.url).searchParams;
  const sessionId = query.get("conversationId") ?? "";
  const root = await workspaceRoot(user.id, sessionId);
  if (!root) return NextResponse.json({ error: "Workspace not found." }, { status: 404 });
  let manifest: { files?: Record<string, Record<string, unknown>> } = {};
  const safeManifest = await safeFilePath(root, path.join(root, ".hina_manifest.json"));
  try { if (safeManifest) manifest = JSON.parse(await readFile(safeManifest.path, "utf8")) as typeof manifest; } catch { /* Older sessions may not have a manifest yet. */ }
  const filePath = query.get("path");
  const logPath = query.get("log");
  if (logPath) {
    if (!safeRelative(logPath) || logPath.startsWith("../")) return NextResponse.json({ error: "Invalid log path." }, { status: 400 });
    const target = path.resolve(root, "logs", logPath);
    if (!within(path.join(root, "logs"), target)) return NextResponse.json({ error: "Invalid log path." }, { status: 400 });
    const safeFile = await safeFilePath(path.join(root, "logs"), target);
    if (!safeFile || safeFile.info.size > 250_000) return NextResponse.json({ error: "Log not found or too large." }, { status: 404 });
    return NextResponse.json({ path: logPath, content: await readFile(safeFile.path, "utf8") }, { headers: { "Cache-Control": "private, no-store" } });
  }
  if (filePath) {
    if (!safeRelative(filePath)) return NextResponse.json({ error: "Invalid workspace path." }, { status: 400 });
    const projectPath = path.resolve(root, "project", filePath);
    const originalPath = path.resolve(root, "input_copies", filePath);
    if (!within(path.join(root, "project"), projectPath)) return NextResponse.json({ error: "Invalid workspace path." }, { status: 400 });
    const readSafe = async (base: string, target: string) => {
      const safe = await safeFilePath(base, target);
      if (!safe || safe.info.size > 100_000) return "";
      return await readFile(safe.path, "utf8");
    };
    const projectRecord = manifest.files?.[`project/${filePath}`] ?? {};
    let resolvedOriginal = originalPath;
    if (typeof projectRecord.originUpload === "string") {
      const entries = await readdir(path.join(root, "input_copies")).catch(() => []);
      const match = entries.find((name) => name.startsWith(`${projectRecord.originUpload}--`));
      if (match) resolvedOriginal = path.join(root, "input_copies", match);
    }
    const [original, current] = await Promise.all([readSafe(path.join(root, "input_copies"), resolvedOriginal), readSafe(path.join(root, "project"), projectPath)]);
    const oldLines = original.split("\n");
    const newLines = current.split("\n");
    const diff = original === current ? "" : [`--- input_copies/${filePath}`, `+++ project/${filePath}`, ...oldLines.map((line) => `-${line}`), ...newLines.map((line) => `+${line}`)].join("\n");
    return NextResponse.json({ path: filePath, state: manifest.files?.[`project/${filePath}`]?.state ?? (current ? "added" : "deleted"), diff: diff.slice(0, 100_000) }, { headers: { "Cache-Control": "private, no-store" } });
  }
  const folders = ["project", "input_copies", "exports", "logs"];
  const trees = Object.fromEntries(await Promise.all(folders.map(async (folder) => {
    const base = path.join(root, folder);
    const result: Array<{ path: string; size: number; updatedAt: string }> = [];
    async function walk(directory: string) {
      let entries;
      try { entries = await readdir(directory, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        const target = path.join(directory, entry.name);
        if (entry.isDirectory()) await walk(target);
        else if (entry.isFile() && result.length < 1000) {
          const info = await stat(target).catch(() => null);
          if (info) result.push({ path: path.relative(base, target).split(path.sep).join("/"), size: info.size, updatedAt: info.mtime.toISOString() });
        }
      }
    }
    await walk(base);
    return [folder, result.sort((a, b) => a.path.localeCompare(b.path))] as const;
  })));
  const recentLogs = await Promise.all((trees.logs as Array<{ path: string; updatedAt: string }>)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 20)
    .map(async (entry) => {
      const safe = await safeFilePath(path.join(root, "logs"), path.join(root, "logs", entry.path));
      if (!safe || safe.info.size > 250_000) return { path: entry.path, updatedAt: entry.updatedAt, command: "", exitCode: null, durationMs: null, output: "Log unavailable.", truncated: false };
      const content = await readFile(safe.path, "utf8");
      const lines = content.split("\n");
      const command = (lines[0] ?? "").replace(/^\$\s?/, "");
      const exitCode = Number((lines.find((line) => line.startsWith("exit_code=")) ?? "").slice("exit_code=".length));
      const durationMs = Number((lines.find((line) => line.startsWith("duration_ms=")) ?? "").slice("duration_ms=".length));
      const bodyStart = content.indexOf("\n\n");
      const fullOutput = bodyStart >= 0 ? content.slice(bodyStart + 2).trim() : "(no output)";
      const limit = 8_000;
      return {
        path: entry.path,
        updatedAt: entry.updatedAt,
        command,
        exitCode: Number.isFinite(exitCode) ? exitCode : null,
        durationMs: Number.isFinite(durationMs) ? durationMs : null,
        output: fullOutput.length > limit ? `${fullOutput.slice(0, limit)}\n… output shortened` : fullOutput,
        truncated: fullOutput.length > limit,
      };
    }));
  return NextResponse.json({ conversationId: sessionId, manifest, trees, recentLogs }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in to update the workspace." }, { status: 401 });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Invalid workspace request" }, { status: 400 });
  const input = body as Record<string, unknown>;
  if (typeof input.conversationId !== "string") return NextResponse.json({ error: "Invalid workspace action" }, { status: 400 });
  const root = await workspaceRoot(user.id, input.conversationId);
  if (!root) return NextResponse.json({ error: "Workspace not found." }, { status: 404 });
  if (input.action === "rebuild") {
    for (const name of ["input_copies", "project", "exports", "logs", ".pylib", "meta", "uploads"]) {
      const target = path.join(root, name);
      const info = await lstat(target).catch(() => null);
      if (info?.isSymbolicLink()) await unlink(target);
      else if (info && !info.isDirectory()) return NextResponse.json({ error: `Workspace path ${name} is not a directory.` }, { status: 400 });
      if (!info || info.isSymbolicLink()) await mkdir(target, { mode: 0o700 });
    }
    const manifestPath = path.join(root, ".hina_manifest.json");
    const manifestInfo = await lstat(manifestPath).catch(() => null);
    if (manifestInfo?.isSymbolicLink()) await unlink(manifestPath);
    else if (manifestInfo && !manifestInfo.isFile()) return NextResponse.json({ error: "Workspace manifest path is not a regular file." }, { status: 400 });
    if (!manifestInfo || manifestInfo.isSymbolicLink()) await writeFile(manifestPath, JSON.stringify({ version: 1, files: {}, updatedAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
    const baselinePath = path.join(root, "meta", "baseline.json");
    const baselineInfo = await lstat(baselinePath).catch(() => null);
    if (baselineInfo?.isSymbolicLink()) await unlink(baselinePath);
    else if (baselineInfo && !baselineInfo.isFile()) return NextResponse.json({ error: "Workspace baseline path is not a regular file." }, { status: 400 });
    if (!baselineInfo || baselineInfo.isSymbolicLink()) await writeFile(baselinePath, JSON.stringify({ version: 1, directories: ["input_copies", "project", "exports", "logs", ".pylib", "meta", "uploads"], createdAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
    const snapshots = path.join(root, "input_copies");
    const project = path.join(root, "project");
    const restored: string[] = [];
    for (const name of await readdir(snapshots).catch(() => [])) {
      const match = name.match(/^([0-9a-f]{8}-[0-9a-f-]{27})--(.+)$/i);
      if (!match) continue;
      const safeName = path.basename(match[2]);
      const original = await safeFilePath(snapshots, path.join(snapshots, name));
      if (!original) continue;
      const target = path.join(project, safeName);
      const targetInfo = await lstat(target).catch(() => null);
      if (targetInfo?.isSymbolicLink()) await unlink(target);
      else if (targetInfo) continue;
      await copyFile(original.path, target);
      restored.push(safeName);
    }
    return NextResponse.json({ ok: true, rebuilt: true, restored: restored.slice(0, 100) });
  }
  if (input.action !== "revert" || typeof input.path !== "string" || !safeRelative(input.path)) return NextResponse.json({ error: "Invalid workspace action" }, { status: 400 });
  const manifestPath = path.join(root, ".hina_manifest.json");
  let manifest: { files?: Record<string, Record<string, unknown>> } = {};
  const safeManifest = await safeFilePath(root, manifestPath);
  try { if (safeManifest) manifest = JSON.parse(await readFile(safeManifest.path, "utf8")) as typeof manifest; } catch { /* Legacy workspace. */ }
  const rel = input.path;
  const projectPath = path.resolve(root, "project", rel);
  const originalBase = path.resolve(root, "input_copies");
  if (!within(path.join(root, "project"), projectPath)) return NextResponse.json({ error: "Invalid workspace path." }, { status: 400 });
  const record = manifest.files?.[`project/${rel}`] ?? {};
  const uploadId = typeof record.originUpload === "string" ? record.originUpload : "";
  let originalPath = path.resolve(originalBase, rel);
  if (uploadId) {
    const candidates = await readdir(originalBase).catch(() => []);
    const match = candidates.find((name) => name.startsWith(`${uploadId}--`));
    if (match) originalPath = path.join(originalBase, match);
  }
  const safeOriginal = await safeFilePath(originalBase, originalPath);
  if (!safeOriginal) {
    await unlink(projectPath).catch(() => undefined);
    return NextResponse.json({ ok: true, path: rel, removed: true });
  }
  const projectBase = path.join(root, "project");
  if (!(await ensureSafeDirectories(projectBase, path.dirname(projectPath)))) return NextResponse.json({ error: "Project path contains an unsafe directory." }, { status: 400 });
  try {
    const existing = await lstat(projectPath).catch(() => null);
    if (existing?.isDirectory()) return NextResponse.json({ error: "Project path points to a directory." }, { status: 400 });
    if (existing?.isSymbolicLink()) await unlink(projectPath);
    await copyFile(safeOriginal.path, projectPath);
  } catch {
    await unlink(projectPath).catch(() => undefined);
    return NextResponse.json({ error: "Could not restore the original snapshot." }, { status: 500 });
  }
  return NextResponse.json({ ok: true, path: rel });
}
