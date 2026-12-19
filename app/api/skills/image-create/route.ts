import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { skillOutputDirectory } from "@/lib/files/user-output";
import { getSettings } from "@/lib/setting/settings";

export const maxDuration = 600;

const allowedSizes = new Set(["1024x1024", "1536x1024", "1024x1536"]);

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Sign in to create an image." }, { status: 401 });
  const origin = request.headers.get("origin");
  if (origin) {
    try { if (new URL(origin).origin !== new URL(request.url).origin) return NextResponse.json({ error: "This request came from another site." }, { status: 403 }); }
    catch { return NextResponse.json({ error: "Invalid request origin." }, { status: 403 }); }
  }

  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Add an image description." }, { status: 400 });
  const input = body as Record<string, unknown>;
  const prompt = typeof input.prompt === "string" ? input.prompt.trim().slice(0, 4000) : "";
  const size = typeof input.size === "string" && allowedSizes.has(input.size) ? input.size : "1024x1024";
  if (prompt.length < 3) return NextResponse.json({ error: "Describe the image you want to create." }, { status: 400 });

  const settingsResult = await getSettings(user.id);
  if (!settingsResult.ok || !settingsResult.settings) return NextResponse.json({ error: "Image settings could not be loaded." }, { status: 500 });
  const { imageApiUrl, imageApiKey, imageModel } = settingsResult.settings;
  if (!imageApiUrl?.trim()) return NextResponse.json({ error: "Add an image endpoint in Settings." }, { status: 400 });
  if (!imageApiKey?.trim()) return NextResponse.json({ error: "Add an image API key in Settings." }, { status: 400 });

  let endpoint: URL;
  try {
    endpoint = new URL(imageApiUrl.trim());
    if (endpoint.protocol !== "https:" && endpoint.hostname !== "localhost" && endpoint.hostname !== "127.0.0.1") throw new Error("Image endpoint must use HTTPS.");
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Enter a valid image endpoint URL." }, { status: 400 });
  }

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${imageApiKey.trim()}` },
      body: JSON.stringify({ model: imageModel?.trim() || "gpt-image-1", prompt, size, n: 1 }),
      signal: AbortSignal.timeout(540_000),
      cache: "no-store",
    });
    const text = await response.text();
    if (!response.ok) return NextResponse.json({ error: `Image provider returned ${response.status}: ${text.slice(0, 500)}` }, { status: 502 });
    let payload: Record<string, unknown>;
    try { payload = JSON.parse(text) as Record<string, unknown>; }
    catch { return NextResponse.json({ error: "Image provider returned invalid JSON." }, { status: 502 }); }
    const first = Array.isArray(payload.data) ? payload.data[0] : Array.isArray(payload.images) ? payload.images[0] : payload;
    if (!first || typeof first !== "object") return NextResponse.json({ error: "Image provider did not return an image." }, { status: 502 });
    const item = first as Record<string, unknown>;
    let imageUrl = typeof item.url === "string" ? item.url : typeof item.image_url === "string" ? item.image_url : "";
    const encoded = typeof item.b64_json === "string" ? item.b64_json : typeof item.base64 === "string" ? item.base64 : "";
    if (encoded) {
      if (encoded.length > 32_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return NextResponse.json({ error: "Image provider returned invalid or oversized image data." }, { status: 502 });
      const bytes = Buffer.from(encoded, "base64");
      if (bytes.length > 24_000_000) return NextResponse.json({ error: "Generated image is too large to save." }, { status: 413 });
      const mimeType = typeof item.mime_type === "string" && /^image\/(?:png|jpeg|webp)$/.test(item.mime_type) ? item.mime_type : "image/png";
      const extension = mimeType === "image/jpeg" ? "jpg" : mimeType === "image/webp" ? "webp" : "png";
      const relativePath = `generated/${randomUUID()}.${extension}`;
      const destination = path.join(skillOutputDirectory(user.id, "image-creation"), relativePath);
      await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
      await fs.chmod(path.dirname(destination), 0o700).catch(() => undefined);
      await fs.writeFile(destination, bytes, { mode: 0o600, flag: "wx" });
      imageUrl = `/api/skill-output?skill_id=image-creation&path=${encodeURIComponent(relativePath)}&inline=1`;
    }
    if (!imageUrl) return NextResponse.json({ error: "Image provider returned neither an image URL nor base64 image data." }, { status: 502 });
    if (imageUrl.startsWith("//")) return NextResponse.json({ error: "Image provider returned an invalid image URL." }, { status: 502 });
    if (!imageUrl.startsWith("/")) {
      try { const remote = new URL(imageUrl); if (remote.protocol !== "https:") throw new Error(); imageUrl = remote.href; }
      catch { return NextResponse.json({ error: "Image provider returned an invalid image URL." }, { status: 502 }); }
    }
    return NextResponse.json({ ok: true, artifact: { kind: "image", url: imageUrl, label: prompt.slice(0, 100), description: prompt } }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error && error.name === "TimeoutError" ? "Image generation timed out. Try again with a smaller or simpler request." : error instanceof Error ? error.message : "Image generation failed." }, { status: 502 });
  }
}
