import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { clearVisionHistory, listVisionSearchSessions } from "@/lib/ai/vision/store";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Sign in to view image history." }, { status: 401 });

  const sessions = listVisionSearchSessions(user.id, 20).map((s) => ({
    id: s.id,
    conversationId: s.conversationId,
    query: s.query,
    category: s.spec.category,
    resultCount: s.results.length,
    provider: s.provider,
    createdAt: s.createdAt,
  }));

  return NextResponse.json({ sessions }, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Sign in to clear image history." }, { status: 401 });

  const includeSaved = new URL(request.url).searchParams.get("includeSaved") === "1";
  const cleared = clearVisionHistory(user.id, { includeSaved });
  return NextResponse.json({ ok: true, cleared }, { headers: { "Cache-Control": "no-store" } });
}
