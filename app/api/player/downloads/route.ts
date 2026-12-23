import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { runSkillFunction } from "@/lib/ai/skills";
import { getSettings } from "@/lib/setting/settings";

async function callPlayerFunction(userId: number, storagePath: string, functionName: string, args: Record<string, unknown>) {
  const raw = await runSkillFunction("agentic", "player", functionName, args, undefined, storagePath, userId);
  try {
    const bridge = JSON.parse(raw) as Record<string, unknown>;
    if (bridge.ok === false) {
      return { ok: false, error: typeof bridge.error === "string" ? bridge.error : "The local player returned an error." };
    }
    const result = bridge.result;
    if (result && typeof result === "object" && !Array.isArray(result)) {
      return result as Record<string, unknown>;
    }
    return bridge;
  } catch {
    return { ok: false, error: "The local player returned an invalid response." };
  }
}

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: "Please sign in to view video downloads." }, { status: 401 });
  const setting = await getSettings(user.id);
  if (!setting.playerStoragePath) return NextResponse.json({ ok: false, error: "Set a cache folder in Settings → Local video player first." }, { status: 400 });
  const result = await callPlayerFunction(user.id, setting.playerStoragePath, "list_downloads", {});
  return NextResponse.json(result, { status: result.ok === false ? 502 : 200 });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: "Please sign in to download videos." }, { status: 401 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }
  const input = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const sourceUrl = typeof input.sourceUrl === "string" ? input.sourceUrl.trim() : "";
  let host = "";
  try { host = new URL(sourceUrl).hostname.toLowerCase().replace(/^www\./, ""); } catch {}
  if (!/^https:\/\//i.test(sourceUrl) || !["youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"].includes(host)) {
    return NextResponse.json({ ok: false, error: "Only YouTube videos can be downloaded." }, { status: 400 });
  }
  const setting = await getSettings(user.id);
  if (!setting.playerStoragePath) return NextResponse.json({ ok: false, error: "Set a cache folder in Settings → Local video player first." }, { status: 400 });
  const quality = typeof input.quality === "string" ? input.quality : "best";
  const result = await callPlayerFunction(user.id, setting.playerStoragePath, "start_download", { url: sourceUrl, quality });
  return NextResponse.json(result, { status: result.ok === false ? 502 : 202 });
}

export async function DELETE(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: "Please sign in to manage video downloads." }, { status: 401 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }
  const filename = body && typeof body === "object" && typeof (body as Record<string, unknown>).filename === "string"
    ? String((body as Record<string, unknown>).filename)
    : "";
  if (!filename || filename.length > 255 || filename.includes("/") || filename.includes("\\")) {
    return NextResponse.json({ ok: false, error: "Choose a valid downloaded video." }, { status: 400 });
  }
  const setting = await getSettings(user.id);
  if (!setting.playerStoragePath) return NextResponse.json({ ok: false, error: "Set a cache folder in Settings → Local video player first." }, { status: 400 });
  const result = await callPlayerFunction(user.id, setting.playerStoragePath, "remove_download", { filename });
  return NextResponse.json(result, { status: result.ok === false ? 404 : 200 });
}
