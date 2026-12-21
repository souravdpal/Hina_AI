import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getSettings } from "@/lib/setting/settings";
import { fetchProviderWithRetry } from "@/lib/ai/provider-retry";

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  try {
    const incoming = await request.formData();
    const file = incoming.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: "Choose a recording to transcribe." }, { status: 400 });
    }
    if (file.size > 25 * 1024 * 1024) {
      return NextResponse.json({ error: "Recordings must be 25 MB or smaller." }, { status: 413 });
    }
    const result = await getSettings(user.id);
    if (!result.ok || !result.settings) return NextResponse.json({ error: "Could not load voice settings." }, { status: 500 });
    const settings = result.settings;
    const outgoing = new FormData();
    outgoing.append("file", file, file.name || "recording.webm");
    outgoing.append("model", settings.transcriptionModel || "whisper-1");
    outgoing.append("response_format", "json");
    const configuredUrl = settings.transcriptionApiUrl || "https://api.openai.com/v1/audio/transcriptions";
    const transcriptionUrl = configuredUrl === "https://api.openai.com/v1/audio/transcriptions"
      ? (settings.completionUrl || "https://api.openai.com/v1/chat/completions").replace(/\/chat\/completions\/?$/, "").replace(/\/$/, "") + "/audio/transcriptions"
      : configuredUrl;
    const apiKey = settings.transcriptionApiKey || settings.apiKey || "";
    if (apiKey && !/^[\x21-\x7e]+$/.test(apiKey.trim())) {
      return NextResponse.json({ error: "The transcription API key contains unsupported characters. Re-enter the key in Settings." }, { status: 400 });
    }
    const response = await fetchProviderWithRetry(() => fetch(transcriptionUrl, {
      method: "POST",
      headers: apiKey.trim() ? { Authorization: `Bearer ${apiKey.trim()}` } : undefined,
      body: outgoing,
      signal: AbortSignal.timeout(90000),
    }), { signal: request.signal, maxWaitMs: 90_000 });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 500);
      return NextResponse.json({ error: `Transcription provider returned ${response.status}: ${detail || response.statusText}` }, { status: 502 });
    }
    const data = (await response.json()) as { text?: unknown };
    if (typeof data.text !== "string") return NextResponse.json({ error: "Transcription provider returned no text." }, { status: 502 });
    return NextResponse.json({ text: data.text });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Transcription failed.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
