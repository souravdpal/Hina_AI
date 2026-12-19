import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getSettings, saveSetting } from "@/lib/setting/settings";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const result = await getSettings(user.id);
  return NextResponse.json(result.ok ? { ok: true, settings: { rpApiKey: result.settings?.rpApiKey ?? "", rpCompletionUrl: result.settings?.rpCompletionUrl, rpModel: result.settings?.rpModel } } : result, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const body = await request.json() as Record<string, unknown>;
    const current = await getSettings(user.id);
    if (!current.ok || !current.settings) return NextResponse.json({ error: "RP settings could not be loaded." }, { status: 500 });
    const result = await saveSetting({
      ...current.settings,
      rpApiKey: typeof body.rpApiKey === "string" ? body.rpApiKey : "",
      rpCompletionUrl: typeof body.rpCompletionUrl === "string" ? body.rpCompletionUrl : "",
      rpModel: typeof body.rpModel === "string" ? body.rpModel : "",
    }, user.id);
    if (!result.ok) return NextResponse.json(result, { status: 400 });
    return NextResponse.json({ ok: true, settings: { rpApiKey: result.settings?.rpApiKey ?? "", rpCompletionUrl: result.settings?.rpCompletionUrl, rpModel: result.settings?.rpModel } });
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 });
  }
}
