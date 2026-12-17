import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { allRegisteredProviders } from "@/lib/ai/vision/providers";
import {
  getVisionFeedbackProfile,
  listSavedVisionImages,
  recordVisionFeedback,
  saveVisionImage,
  unsaveVisionImage,
} from "@/lib/ai/vision/store";
import type { VisionFeedbackAction, VisionImageResult } from "@/lib/ai/vision/types";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Sign in to view saved images." }, { status: 401 });

  const saved = listSavedVisionImages(user.id, 100);
  const profile = getVisionFeedbackProfile(user.id);
  return NextResponse.json(
    {
      saved,
      savedIds: [...profile.savedIds],
      providers: allRegisteredProviders(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Sign in to save feedback." }, { status: 401 });

  try {
    const body = (await request.json()) as {
      action?: unknown;
      searchId?: unknown;
      conversationId?: unknown;
      resultId?: unknown;
      result?: VisionImageResult;
    };

    const action = String(body.action ?? "");
    const resultId = typeof body.resultId === "string" ? body.resultId.trim().slice(0, 120) : "";
    const searchId = typeof body.searchId === "string" ? body.searchId.trim().slice(0, 120) : "";
    const conversationId = typeof body.conversationId === "string" && /^[\w-]{1,100}$/.test(body.conversationId)
      ? body.conversationId
      : "direct-search";

    if (!resultId) {
      return NextResponse.json({ error: "A valid resultId is required." }, { status: 400 });
    }

    if (action === "unsave") {
      unsaveVisionImage(user.id, resultId);
      const profile = getVisionFeedbackProfile(user.id);
      return NextResponse.json({ ok: true, savedIds: [...profile.savedIds] });
    }

    if (!["opened", "saved", "rejected", "refined"].includes(action)) {
      return NextResponse.json({ error: "Unsupported feedback action." }, { status: 400 });
    }

    const recorded = recordVisionFeedback(
      user.id,
      conversationId,
      searchId,
      resultId,
      action as VisionFeedbackAction,
      body.result ? { result: body.result } : undefined,
    );

    if (action === "saved" && body.result && body.result.id === resultId) {
      saveVisionImage(user.id, body.result, { searchId, conversationId });
    }

    const profile = getVisionFeedbackProfile(user.id);
    return NextResponse.json({
      ok: recorded || action === "saved",
      savedIds: [...profile.savedIds],
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not record feedback.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
