import { NextResponse } from "next/server";
import type { ChatSettings } from "@/interface";
import { getSessionUser } from "@/lib/auth/session";
import { getSettings, saveSetting } from "@/lib/setting/settings";

export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized" },
      { status: 401 }
    );
  }

  const result = await getSettings(user.id);
  return NextResponse.json(result, {
    status: result.ok ? 200 : 500,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized" },
      { status: 401 }
    );
  }

  try {
    const body = (await request.json()) as Partial<ChatSettings>;
    const result = await saveSetting(body, user.id);
    return NextResponse.json(result, {
      status: result.ok ? 200 : 400,
    });
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON request body" },
      { status: 400 }
    );
  }
}
