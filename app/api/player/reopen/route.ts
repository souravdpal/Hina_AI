import { NextResponse } from "next/server";
import type { SkillGuiArtifact } from "@/interface/chat";
import { getSessionUser } from "@/lib/auth/session";
import { getPlayerHistoryMap, savePlayerProgress } from "@/lib/ai/memory";
import { runSkillFunction } from "@/lib/ai/skills";
import { getSettings } from "@/lib/setting/settings";

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Please sign in to play videos." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });
  }

  const input = body as Record<string, unknown>;
  const sourceUrl = typeof input.sourceUrl === "string" ? input.sourceUrl.trim() : "";
  if (!sourceUrl || !/^https?:\/\//i.test(sourceUrl)) {
    return NextResponse.json({ ok: false, error: "A valid video URL is required." }, { status: 400 });
  }

  const quality = typeof input.quality === "string" ? input.quality.trim() : "";
  const reset = input.reset === true;
  const requestedStart = typeof input.startTime === "number" && Number.isFinite(input.startTime) && input.startTime > 0
    ? input.startTime
    : 0;

  const historyMap = getPlayerHistoryMap(user.id);
  const saved = historyMap.get(sourceUrl);
  const startTime = reset ? 0 : (requestedStart > 0 ? requestedStart : (saved?.resumeTime ?? 0));

  if (reset) {
    savePlayerProgress(user.id, {
      sourceUrl,
      title: saved?.title,
      quality: quality || saved?.quality || "best",
      resumeTime: 0,
      duration: saved?.duration ?? 0,
      reset: true,
    });
  }

  const setting = await getSettings(user.id);
  let emittedArtifact: SkillGuiArtifact | null = null;

  const rawResult = await runSkillFunction(
    "coding",
    "player",
    "play_video",
    {
      url: sourceUrl,
      quality: quality || saved?.quality || "",
      start_time: startTime,
    },
    (event) => {
      if (event.type === "skill_artifact" && event.artifact.kind === "player") {
        emittedArtifact = event.artifact;
      }
    },
    setting.playerStoragePath ?? "",
    user.id
  );

  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(rawResult) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Could not start the local player." }, { status: 500 });
  }

  if (parsed.ok === false || typeof parsed.error === "string") {
    return NextResponse.json(
      { ok: false, error: typeof parsed.error === "string" ? parsed.error : "Could not reopen video." },
      { status: 400 }
    );
  }

  const artifact = emittedArtifact ?? {
    kind: "player" as const,
    url: typeof parsed.stream_url === "string" ? parsed.stream_url : "",
    sessionId: typeof parsed.session_id === "string" ? parsed.session_id : "",
    sourceUrl,
    quality: typeof parsed.quality === "string" ? parsed.quality : (quality || "best"),
    label: typeof parsed.title === "string" ? parsed.title : (saved?.title || "Video"),
  };

  if (!artifact.url || !artifact.sessionId) {
    return NextResponse.json({ ok: false, error: "Player session did not initialize." }, { status: 500 });
  }

  savePlayerProgress(user.id, {
    sourceUrl,
    sessionId: artifact.sessionId,
    title: artifact.label,
    quality: artifact.quality,
    resumeTime: startTime,
    duration: saved?.duration ?? 0,
    reset,
  });

  return NextResponse.json({
    ok: true,
    artifact: {
      ...artifact,
      resumeTime: startTime,
      ...(saved?.duration ? { duration: saved.duration } : {}),
    },
  });
}
