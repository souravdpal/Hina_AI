import { randomUUID } from "node:crypto";
import { chmod, mkdir, readdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

export type UploadedInputFile = {
  id: string;
  filename: string;
  size: number;
  mimeType: string;
  storagePath: string;
  url: string;
};

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_BATCH_BYTES = 150 * 1024 * 1024;
const MAX_FILE_COUNT = 10;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class InputFileError extends Error {}

export function isUploadedFileId(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export function inputDirectory(userId: number) {
  return path.join(process.cwd(), "data", "input", String(userId));
}

function metadataDirectory(userId: number) {
  return path.join(inputDirectory(userId), ".metadata");
}

function cleanFilename(filename: string) {
  const leaf = path.basename(filename.replaceAll("\\", "/"));
  const cleaned = leaf.normalize("NFC").replace(/[\u0000-\u001f\u007f/\\]/g, "_").replace(/^\.+/, "").trim();
  return (cleaned || "upload").slice(0, 180);
}

function cleanMimeType(mimeType: string) {
  return /^[\w.+-]+\/[\w.+-]+$/.test(mimeType) ? mimeType.slice(0, 120) : "application/octet-stream";
}

export async function saveUserInputFiles(userId: number, files: File[]) {
  if (!files.length) throw new InputFileError("Choose at least one file to upload.");
  if (files.length > MAX_FILE_COUNT) throw new InputFileError(`Choose no more than ${MAX_FILE_COUNT} files at once.`);
  let batchSize = 0;
  for (const file of files) {
    if (file.size > MAX_FILE_BYTES) throw new InputFileError(`${cleanFilename(file.name)} is larger than 50 MB.`);
    batchSize += file.size;
  }
  if (batchSize > MAX_BATCH_BYTES) throw new InputFileError("The selected files exceed the 150 MB upload limit.");

  const directory = inputDirectory(userId);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700).catch(() => undefined);
  const metadataFolder = metadataDirectory(userId);
  await mkdir(metadataFolder, { recursive: true, mode: 0o700 });
  await chmod(metadataFolder, 0o700).catch(() => undefined);
  const saved: UploadedInputFile[] = [];
  try {
    for (const file of files) {
      const id = randomUUID();
      const filename = cleanFilename(file.name);
      const storagePath = path.join(directory, `${id}--${filename}`);
      const mimeType = cleanMimeType(file.type);
      const bytes = Buffer.from(await file.arrayBuffer());
      await writeFile(storagePath, bytes, { flag: "wx", mode: 0o600 });
      try {
        await writeFile(path.join(metadataFolder, `${id}.json`), JSON.stringify({ mimeType }), { flag: "wx", mode: 0o600 });
      } catch (error) {
        await unlink(storagePath).catch(() => undefined);
        await unlink(path.join(metadataFolder, `${id}.json`)).catch(() => undefined);
        throw error;
      }
      saved.push({
        id,
        filename,
        size: bytes.byteLength,
        mimeType,
        storagePath,
        url: `/api/files?id=${encodeURIComponent(id)}`,
      });
    }
  } catch (error) {
    await Promise.all(saved.flatMap((file) => [file.storagePath, path.join(metadataFolder, `${file.id}.json`)]).map((filename) => unlink(filename).catch(() => undefined)));
    if (error instanceof InputFileError) throw error;
    throw new Error("The files could not be saved. Check available disk space and folder permissions.");
  }
  return saved;
}

async function findOwnedFile(userId: number, id: string) {
  if (!isUploadedFileId(id)) return null;
  const directory = inputDirectory(userId);
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return null;
  }
  const entry = entries.find((candidate) => candidate.isFile() && candidate.name.startsWith(`${id}--`));
  if (!entry) return null;
  const filename = entry.name.slice(id.length + 2);
  const storagePath = path.join(directory, entry.name);
  try {
    const info = await stat(storagePath);
    if (!info.isFile()) return null;
    let mimeType = "application/octet-stream";
    try {
      const metadata = JSON.parse(await readFile(path.join(metadataDirectory(userId), `${id}.json`), "utf8")) as { mimeType?: unknown };
      if (typeof metadata.mimeType === "string") mimeType = cleanMimeType(metadata.mimeType);
    } catch { /* Old or missing metadata falls back to a safe download type. */ }
    return { id, filename, size: info.size, storagePath, mimeType };
  } catch {
    return null;
  }
}

async function findSessionCopy(userId: number, id: string) {
  if (!isUploadedFileId(id)) return null;
  const outputRoot = path.join(process.cwd(), "data", "output", String(userId), "manage-files");
  const legacyUploads = path.join(outputRoot, "uploads");
  const sessionRoot = path.join(outputRoot, "sessions");
  const candidates: string[] = [];
  try {
    for (const entry of await readdir(legacyUploads, { withFileTypes: true }).catch(() => [])) {
      if (entry.isFile() && entry.name.startsWith(`${id}--`)) candidates.push(path.join(legacyUploads, entry.name));
    }
    for (const session of await readdir(sessionRoot, { withFileTypes: true }).catch(() => [])) {
      if (!session.isDirectory()) continue;
      const uploads = path.join(sessionRoot, session.name, "uploads");
      for (const entry of await readdir(uploads, { withFileTypes: true }).catch(() => [])) {
        if (entry.isFile() && entry.name.startsWith(`${id}--`)) candidates.push(path.join(uploads, entry.name));
      }
    }
  } catch {
    return null;
  }
  const rankedCandidates = await Promise.all(candidates.map(async (candidate) => {
    try {
      const info = await stat(candidate);
      return info.isFile() ? { path: candidate, modified: info.mtimeMs } : null;
    } catch {
      return null;
    }
  }));
  const storagePath = rankedCandidates.filter((item): item is { path: string; modified: number } => Boolean(item))
    .sort((left, right) => right.modified - left.modified)[0]?.path;
  if (!storagePath) return null;
  try {
    const info = await stat(storagePath);
    if (!info.isFile()) return null;
    const filename = path.basename(storagePath).slice(id.length + 2);
    let mimeType = "application/octet-stream";
    const sessionDirectory = path.dirname(path.dirname(storagePath));
    try {
      const metadata = JSON.parse(await readFile(path.join(sessionDirectory, ".metadata", `${id}.json`), "utf8")) as { mimeType?: unknown };
      if (typeof metadata.mimeType === "string") mimeType = cleanMimeType(metadata.mimeType);
    } catch { /* The session copy remains downloadable with a safe fallback type. */ }
    return { id, filename, size: info.size, storagePath, mimeType };
  } catch {
    return null;
  }
}

export async function resolveUserInputFiles(userId: number, ids: string[]): Promise<UploadedInputFile[]> {
  const uniqueIds = [...new Set(ids)].slice(0, MAX_FILE_COUNT);
  const files = await Promise.all(uniqueIds.map((id) => findOwnedFile(userId, id)));
  return files.flatMap((file) => file ? [{
    ...file,
    url: `/api/files?id=${encodeURIComponent(file.id)}`,
  }] : []);
}

export async function readUserInputFile(userId: number, id: string) {
  const file = await findOwnedFile(userId, id) ?? await findSessionCopy(userId, id);
  if (!file) return null;
  const bytes = await readFile(file.storagePath);
  return { ...file, bytes };
}

export async function removeUserInputFile(userId: number, id: string) {
  const file = await findOwnedFile(userId, id);
  if (!file) return false;
  await unlink(file.storagePath);
  await unlink(path.join(metadataDirectory(userId), `${file.id}.json`)).catch(() => undefined);
  return true;
}
