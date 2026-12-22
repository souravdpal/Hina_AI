import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getSettings } from "@/lib/setting/settings";
import { classifyCommandRisk, normalizeRoots, runApprovedHostCmd, runReadOnlyCmd } from "@/lib/pc-bridge";

async function getRoots(userId: number) {
  const s = await Promise.resolve(getSettings(userId));
  return s.ok ? normalizeRoots(s.hostReadonlyPaths, s.playerStoragePath) : [];
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const roots = await getRoots(user.id);
  if (!roots.length) return NextResponse.json({ ok: false, error: "No allowed host folders configured under Settings → Read-only host paths." }, { status: 400 });

  const body = (await request.json().catch(() => ({}))) as { command?: string; cwd?: string; approved?: boolean };
  const command = String(body.command || "").trim();
  if (!command) return NextResponse.json({ ok: false, error: "Empty command." }, { status: 400 });

  const info = classifyCommandRisk(command);
  if (info.risk !== "low" && body.approved !== true) {
    return NextResponse.json({ ok: false, requiresApproval: true, ...info, error: "Explicit user approval is required for this command." }, { status: 403 });
  }

  try {
    const res = info.risk === "low"
      ? { exitCode: 0, ...(await runReadOnlyCmd(command, body.cwd, roots)) }
      : await runApprovedHostCmd(command, body.cwd, roots);
    return NextResponse.json({ ok: true, ...info, ...res });
  } catch (err) {
    return NextResponse.json({ ok: false, ...info, error: err instanceof Error ? err.message : "Command failed." }, { status: 400 });
  }
}
