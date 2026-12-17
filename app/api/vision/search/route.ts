import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getSettings } from "@/lib/setting/settings";
import { searchVisionGallery } from "@/lib/ai/vision/gallery";
import { getVisionSearchSession, visionResultsForChat } from "@/lib/ai/vision/store";
import type { VisionIntentAction } from "@/lib/ai/vision/types";

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in to search images." }, { status: 401 });

  try {
    const body = (await request.json()) as {
      query?: unknown;
      conversationId?: unknown;
      searchId?: unknown;
      action?: unknown;
      page?: unknown;
      count?: unknown;
      excludeResultIds?: unknown;
      weights?: unknown;
    };

    const query = typeof body.query === "string" ? body.query.trim() : "";
    const actionOverride = ["search", "paginate", "refine", "open_result", "save_result", "reject_result"].includes(String(body.action))
      ? (body.action as VisionIntentAction)
      : undefined;

    if (!query && actionOverride !== "paginate") {
      return NextResponse.json({ error: "Enter a search query." }, { status: 400 });
    }
    if (query.length > 500) {
      return NextResponse.json({ error: "Search queries must be 500 characters or fewer." }, { status: 413 });
    }

    const conversationId = typeof body.conversationId === "string" && /^[\w-]{1,100}$/.test(body.conversationId)
      ? body.conversationId
      : "direct-search";
    const previous = typeof body.searchId === "string" ? getVisionSearchSession(user.id, body.searchId) : undefined;
    const page = typeof body.page === "number" && Number.isInteger(body.page) && body.page >= 1 ? body.page : undefined;
    const count = typeof body.count === "number" && Number.isFinite(body.count) ? Math.max(1, Math.min(90, Math.round(body.count))) : undefined;
    const excludeResultIds = Array.isArray(body.excludeResultIds)
      ? body.excludeResultIds.filter((id): id is string => typeof id === "string").slice(0, 200)
      : undefined;

    const settingsRes = await getSettings(user.id);
    const settings = settingsRes.settings;
    const configuredKey = settings?.searchApiKey?.trim() || settings?.apiKey?.trim() || "";

    const gallery = await searchVisionGallery({
      userId: user.id,
      request: count && !/\b\d+\s+(?:images?|photos?|pictures?|pics?)\b/i.test(query)
        ? `${query || "show more"} ${count} images`
        : query || "show more",
      conversationId,
      settings: {
        searchProvider: settings?.searchProvider,
        searchApiUrl: settings?.searchApiUrl,
        searchApiKey: configuredKey,
      },
      options: {
        conversationId,
        previous,
        page,
        actionOverride,
        excludeResultIds,
      },
    });

    const chatPayload = visionResultsForChat(gallery.session, new Set(gallery.savedIds));
    return NextResponse.json(
      {
        ...chatPayload,
        action: gallery.action,
        pageResults: gallery.pageResults,
        diagnostics: gallery.session.diagnostics,
        targetResult: gallery.targetResult,
        targetIndex: gallery.targetIndex,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Vision search failed.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
