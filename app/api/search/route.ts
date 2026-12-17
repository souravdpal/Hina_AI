import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { searchForUser, searchWebWithImages, type SearchKind } from "@/lib/ai/search";
import { getVisionSearchSession } from "@/lib/ai/vision/store";
import type { VisionIntentAction } from "@/lib/ai/vision/types";

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in to search." }, { status: 401 });
  try {
    const body = (await request.json()) as {
      query?: unknown;
      kind?: unknown;
      count?: unknown;
      conversationId?: unknown;
      searchId?: unknown;
      page?: unknown;
      action?: unknown;
    };
    const kind: SearchKind = body.kind === "images" ? "images" : "web";
    const actionOverride = ["search", "paginate", "refine"].includes(String(body.action))
      ? (body.action as VisionIntentAction)
      : undefined;
    const rawQuery = typeof body.query === "string" ? body.query.trim() : "";

    if (!rawQuery && !(kind === "images" && actionOverride === "paginate")) {
      return NextResponse.json({ error: "Enter a search query." }, { status: 400 });
    }
    if (rawQuery.length > 500) {
      return NextResponse.json({ error: "Search queries must be 500 characters or fewer." }, { status: 413 });
    }

    const query = rawQuery || "show more";
    const imageCount = typeof body.count === "number" && Number.isFinite(body.count)
      ? Math.max(1, Math.min(90, Math.round(body.count)))
      : 24;
    const conversationId = typeof body.conversationId === "string" && /^[\w-]{1,100}$/.test(body.conversationId)
      ? body.conversationId
      : "direct-search";
    const previous = typeof body.searchId === "string" ? getVisionSearchSession(user.id, body.searchId) : undefined;
    const page = typeof body.page === "number" && Number.isInteger(body.page) && body.page >= 1 ? body.page : undefined;

    const results = kind === "web"
      ? await searchWebWithImages(user.id, query, undefined, undefined, query, { conversationId })
      : await searchForUser(user.id, query, kind, imageCount, {
          conversationId,
          previous,
          page,
          actionOverride,
        });

    return NextResponse.json(results, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Search failed.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
