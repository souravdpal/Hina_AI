import { lstat, realpath } from "node:fs/promises";
import path from "node:path";

const SKILL_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function skillOutputDirectory(userId: number, skillId: string) {
  if (!SKILL_ID_RE.test(skillId)) throw new Error("Invalid skill id.");
  return path.join(process.cwd(), "data", "output", String(userId), skillId);
}

export function isSafeOutputPath(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim() || value.length > 1024 || value.includes("\0")) return false;
  const normalized = value.replaceAll("\\", "/");
  return !normalized.startsWith("/") && !/^[a-zA-Z]:/.test(normalized) && normalized.split("/").every((part) => part && part !== "." && part !== "..");
}

export async function findUserOutputFile(userId: number, skillId: string, relativePath: string) {
  if (!isSafeOutputPath(relativePath)) return null;
  let root: string;
  let filePath: string;
  try {
    root = await realpath(skillOutputDirectory(userId, skillId));
    filePath = await realpath(path.resolve(root, relativePath));
    const relative = path.relative(root, filePath);
    if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
    const info = await lstat(path.resolve(root, relativePath));
    if (!info.isFile() || info.isSymbolicLink()) return null;
    return { path: filePath, filename: path.basename(relativePath), size: info.size };
  } catch {
    return null;
  }
}
