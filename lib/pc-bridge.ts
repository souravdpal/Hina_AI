import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

const BLOCKED_RE = /(^|[\/])(\.ssh|\.gnupg|\.aws|\.env(\.|$)|id_rsa|id_ed25519|credentials|shadow|\.npmrc|\.netrc)/i;

export type PcEntry = {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  mtimeMs: number;
  kind: "dir" | "video" | "image" | "audio" | "pdf" | "text" | "other";
};

export function normalizeRoots(hostPaths: string[] = [], playerPath = ""): string[] {
  const raw = [...hostPaths, ...(playerPath ? [playerPath] : [])];
  const out = new Set<string>();
  for (const r of raw) {
    try {
      if (r && path.isAbsolute(r) && fs.existsSync(r)) out.add(fs.realpathSync(r));
    } catch {}
  }
  return [...out];
}

export function resolveSafePath(target: string, roots: string[]): string | null {
  if (!target || !path.isAbsolute(target) || BLOCKED_RE.test(target)) return null;
  try {
    const real = fs.realpathSync(target);
    if (BLOCKED_RE.test(real)) return null;
    const allowed = roots.some((root) => real === root || real.startsWith(root + path.sep));
    return allowed ? real : null;
  } catch {
    return null;
  }
}

export function kindOf(filePath: string, isDir: boolean): PcEntry["kind"] {
  if (isDir) return "dir";
  const ext = path.extname(filePath).toLowerCase();
  if ([".mp4", ".webm", ".mkv", ".mov", ".m4v", ".avi"].includes(ext)) return "video";
  if ([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".avif"].includes(ext)) return "image";
  if ([".mp3", ".wav", ".ogg", ".m4a", ".flac"].includes(ext)) return "audio";
  if (ext === ".pdf") return "pdf";
  if ([".ts", ".tsx", ".js", ".jsx", ".py", ".md", ".txt", ".json", ".css", ".html", ".sh", ".yaml", ".yml", ".toml", ".log", ".csv", ".sql"].includes(ext)) return "text";
  return "other";
}

export function mimeOf(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    ".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm", ".mkv": "video/x-matroska", ".mov": "video/quicktime",
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml", ".avif": "image/avif",
    ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".m4a": "audio/mp4", ".flac": "audio/flac",
    ".pdf": "application/pdf",
  };
  return map[ext] || "application/octet-stream";
}

export function listDir(dirPath: string, roots: string[]): PcEntry[] {
  const safe = resolveSafePath(dirPath, roots);
  if (!safe) return [];
  const entries: PcEntry[] = [];
  for (const d of fs.readdirSync(safe, { withFileTypes: true })) {
    const full = path.join(safe, d.name);
    if (BLOCKED_RE.test(full)) continue;
    try {
      const st = fs.statSync(full);
      const isDir = st.isDirectory();
      entries.push({ name: d.name, path: full, isDir, size: isDir ? 0 : st.size, mtimeMs: st.mtimeMs, kind: kindOf(full, isDir) });
    } catch {}
  }
  return entries.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name)).slice(0, 400);
}

export function searchFiles(query: string, roots: string[], limit = 60): PcEntry[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const maxScan = Math.max(limit * 6, 300);
  const hits: PcEntry[] = [];
  const skipDirs = new Set(["node_modules", ".git", ".next", "__pycache__", ".cache", "dist", "build", "venv", ".venv"]);
  const priorityDirs = ["downloads", "pictures", "videos", "desktop", "documents"];
  const walk = (dir: string, depth: number) => {
    if (depth > 5 || hits.length >= maxScan) return;
    let items: fs.Dirent[];
    try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    // Check user media folders before other directories at the same level
    items.sort((a, b) => {
      const pa = priorityDirs.indexOf(a.name.toLowerCase());
      const pb = priorityDirs.indexOf(b.name.toLowerCase());
      if (pa !== -1 || pb !== -1) return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb);
      return 0;
    });
    for (const d of items) {
      if (hits.length >= maxScan) break;
      if (skipDirs.has(d.name)) continue;
      if (d.isDirectory() && d.name.startsWith(".")) continue;
      const full = path.join(dir, d.name);
      if (BLOCKED_RE.test(full)) continue;
      const isDir = d.isDirectory();
      const hay = `${d.name} ${full}`.toLowerCase();
      if (terms.every((t) => hay.includes(t))) {
        try {
          const st = fs.statSync(full);
          hits.push({ name: d.name, path: full, isDir, size: isDir ? 0 : st.size, mtimeMs: st.mtimeMs, kind: kindOf(full, isDir) });
        } catch {}
      }
      if (isDir) walk(full, depth + 1);
    }
  };
  for (const r of roots) walk(r, 0);
  // Show media files first, newest first
  const mediaRank = (k: PcEntry["kind"]) => (k === "image" || k === "video" ? 0 : k === "audio" || k === "pdf" ? 1 : 2);
  hits.sort((a, b) => mediaRank(a.kind) - mediaRank(b.kind) || b.mtimeMs - a.mtimeMs);
  return hits.slice(0, limit);
}

const ALLOWED_BINS = new Set(["ls", "find", "grep", "cat", "head", "tail", "wc", "du", "df", "uname", "free", "ps", "top", "pwd", "whoami", "date", "file", "stat", "printenv", "uptime", "sort", "uniq", "cut", "tr", "lscpu", "lsblk", "nproc", "hostname", "id", "git"]);
const ALLOWED_GIT = new Set(["status", "log", "diff", "branch", "show", "rev-parse"]);


function isSafeReadOnlyPipeline(rawCmd: string): boolean {
  const cmd = rawCmd.trim();
  if (!cmd) return false;
  if (/[;<>`$\n\r]/.test(cmd)) return false;
  // Split only on && or single | (reject || or background &)
  if (/\|\||(^|[^&])&([^&]|$)/.test(cmd)) return false;
  const segments = cmd.split(/&&|\|/).map((seg) => seg.trim()).filter(Boolean);
  if (!segments.length) return false;
  for (const seg of segments) {
    const parts = seg.match(/"[^"]*"|'[^']*'|\S+/g)?.map((t) => t.replace(/^['"]|['"]$/g, "")) ?? [];
    const bin = parts[0] || "";
    const args = parts.slice(1);
    if (!ALLOWED_BINS.has(bin)) return false;
    if (bin === "git" && (!args[0] || !ALLOWED_GIT.has(args[0]))) return false;
    if (bin === "find" && args.some((a) => ["-exec", "-execdir", "-delete", "-ok", "-okdir"].includes(a))) return false;
    if (bin === "top" && !args.some((a) => a.startsWith("-b"))) return false;
  }
  return true;
}

export async function runReadOnlyCmd(rawCmd: string, cwd: string | undefined, roots: string[]) {
  const cmd = rawCmd.trim();
  if (!cmd) throw new Error("Empty command.");
  if (isSafeReadOnlyPipeline(cmd) && /&&|\|/.test(cmd)) {
    const safeCwd = cwd ? resolveSafePath(cwd, roots) : roots[0];
    if (!safeCwd) throw new Error("Choose an allowed folder first.");
    const { stdout, stderr } = await execFileAsync("/bin/bash", ["-lc", cmd], { cwd: safeCwd, timeout: 8000, maxBuffer: 256 * 1024 });
    return { cwd: safeCwd, stdout: stdout.slice(0, 60000), stderr: stderr.slice(0, 8000) };
  }
  if (/[;&|`$<>\n\r]/.test(cmd)) throw new Error("Shell chaining, pipes, and redirects are disabled (read-only mode).");
  const parts = cmd.match(/"[^"]*"|'[^']*'|\S+/g)?.map((t) => t.replace(/^['"]|['"]$/g, "")) ?? [];
  const bin = parts[0];
  const args = parts.slice(1);
  if (!ALLOWED_BINS.has(bin)) throw new Error(`Command '${bin}' is not in the read-only allowlist.`);
  if (bin === "git" && (!args[0] || !ALLOWED_GIT.has(args[0]))) throw new Error("Only read-only git commands (status, log, diff, branch, show) are allowed.");
  if (bin === "find" && args.some((a) => ["-exec", "-execdir", "-delete", "-ok", "-okdir"].includes(a))) {
    throw new Error("Modifying find flags are blocked.");
  }
  const safeCwd = cwd ? resolveSafePath(cwd, roots) : roots[0];
  if (!safeCwd) throw new Error("Choose an allowed folder first.");
  const { stdout, stderr } = await execFileAsync(bin, args, {
    cwd: safeCwd,
    shell: false,
    timeout: 8000,
    maxBuffer: 256 * 1024,
  });
  return { cwd: safeCwd, stdout: stdout.slice(0, 60000), stderr: stderr.slice(0, 8000) };
}


export type CommandRisk = "low" | "medium" | "high";

export function classifyCommandRisk(rawCmd: string): { risk: CommandRisk; label: string; color: "white" | "yellow" | "red"; reason: string } {
  const cmd = rawCmd.trim();
  if (!cmd) return { risk: "low", label: "Empty", color: "white", reason: "No command provided." };

  // High-risk (RED): destructive, privilege escalation, system services, pipe-to-shell, system path writes
  const highRe = /(\b(sudo|su|doas|rm|rmdir|dd|mkfs|fdisk|parted|wipefs|shred|kill|pkill|killall|systemctl|service|shutdown|reboot|poweroff|halt|chown|iptables|ufw|crontab)\b|chmod\s+(-R\s+)?777|\|\s*(sh|bash|zsh|python3?)\b|>>?\s*\/(etc|boot|usr|bin|sbin|lib|dev|sys|proc)\b|\beval\b)/i;
  if (highRe.test(cmd)) {
    return {
      risk: "high",
      label: "High Risk",
      color: "red",
      reason: "Can delete files, elevate privileges, stop processes, or change system configuration.",
    };
  }

  // Safe read-only (WHITE): single allowlisted command OR pure read-only && / | pipeline
  if (isSafeReadOnlyPipeline(cmd)) {
    return {
      risk: "low",
      label: "Read / Safe",
      color: "white",
      reason: "Read-only inspection command or pipeline.",
    };
  }

  // Caution / Modify (YELLOW): wallpaper, cp, mv, mkdir, config edits, scripts, pipes
  return {
    risk: "medium",
    label: "Caution / Modify",
    color: "yellow",
    reason: "Modifies files, desktop settings, or runs commands beyond read-only access.",
  };
}

export async function runApprovedHostCmd(rawCmd: string, cwd: string | undefined, roots: string[]) {
  const cmd = rawCmd.trim();
  if (!cmd) throw new Error("Empty command.");
  const safeCwd = cwd ? resolveSafePath(cwd, roots) : roots[0];
  if (!safeCwd) throw new Error("Choose an allowed folder first.");
  try {
    const { stdout, stderr } = await execFileAsync("/bin/bash", ["-lc", cmd], {
      cwd: safeCwd,
      timeout: 15_000,
      maxBuffer: 512 * 1024,
    });
    return { cwd: safeCwd, exitCode: 0, stdout: stdout.slice(0, 60_000), stderr: stderr.slice(0, 12_000) };
  } catch (err: unknown) {
    const e = err as { code?: number; stdout?: string; stderr?: string; message?: string };
    return {
      cwd: safeCwd,
      exitCode: typeof e.code === "number" ? e.code : 1,
      stdout: String(e.stdout || "").slice(0, 60_000),
      stderr: String(e.stderr || e.message || "Command failed.").slice(0, 12_000),
    };
  }
}
