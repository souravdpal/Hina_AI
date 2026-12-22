import fs from "fs";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getSettings } from "@/lib/setting/settings";
import { listDir, normalizeRoots, resolveSafePath, runReadOnlyCmd, searchFiles } from "@/lib/pc-bridge";

async function getRoots(userId: number) {
  const s = await Promise.resolve(getSettings(userId));
  return s.ok ? normalizeRoots(s.hostReadonlyPaths, s.playerStoragePath) : [];
}

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const roots = await getRoots(user.id);
  const url = new URL(request.url);
  const action = url.searchParams.get("action") || "list";
  const target = url.searchParams.get("path") || roots[0] || "";
  const q = url.searchParams.get("q") || "";

  if (!roots.length) {
    return NextResponse.json({ ok: true, roots: [], entries: [], note: "Add folders under Settings → Read-only host paths." });
  }
  if (action === "search") {
    return NextResponse.json({ ok: true, roots, entries: searchFiles(q, roots) });
  }
  if (action === "read") {
    const safe = resolveSafePath(target, roots);
    if (!safe) return NextResponse.json({ ok: false, error: "Path not allowed." }, { status: 403 });
    const st = fs.statSync(safe);
    if (st.isDirectory() || st.size > 512 * 1024) {
      return NextResponse.json({ ok: false, error: "File is too large for inline text preview (max 512 KB)." }, { status: 400 });
    }
    const content = fs.readFileSync(safe, "utf-8");
    return NextResponse.json({ ok: true, path: safe, size: st.size, content });
  }
  const safeDir = resolveSafePath(target, roots) || roots[0];
  return NextResponse.json({ ok: true, roots, cwd: safeDir, entries: listDir(safeDir, roots) });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const roots = await getRoots(user.id);
  if (!roots.length) return NextResponse.json({ ok: false, error: "No allowed host folders configured." }, { status: 400 });
  const body = (await request.json().catch(() => ({}))) as { command?: string; cwd?: string };
  try {
    const res = await runReadOnlyCmd(String(body.command || ""), body.cwd, roots);
    return NextResponse.json({ ok: true, ...res });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : "Command failed." }, { status: 400 });
  }
}
