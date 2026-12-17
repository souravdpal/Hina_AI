import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { savePlayerProgress } from "@/lib/ai/memory";

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json({ ok: false, error: "Invalid payload" }, { status: 400 });
  }

  const input = body as Record<string, unknown>;
  const sourceUrl = typeof input.sourceUrl === "string" ? input.sourceUrl.trim() : "";
  if (!sourceUrl || !/^https?:\/\//i.test(sourceUrl)) {
    return NextResponse.json({ ok: false, error: "A valid sourceUrl is required" }, { status: 400 });
  }

  const resumeTime = typeof input.resumeTime === "number" && Number.isFinite(input.resumeTime) && input.resumeTime >= 0
    ? input.resumeTime
    : 0;
  const duration = typeof input.duration === "number" && Number.isFinite(input.duration) && input.duration > 0
    ? input.duration
    : 0;

  savePlayerProgress(user.id, {
    sourceUrl,
    sessionId: typeof input.sessionId === "string" ? input.sessionId : "",
    title: typeof input.title === "string" ? input.title : "Video",
    quality: typeof input.quality === "string" ? input.quality : "best",
    resumeTime,
    duration,
    reset: input.reset === true,
  });

  return NextResponse.json({ ok: true });
}
