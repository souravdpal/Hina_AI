import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { resolvePermission } from "@/lib/ai/permissions";

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in to respond to this permission." }, { status: 401 });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Invalid permission response" }, { status: 400 });
  const input = body as Record<string, unknown>;
  if (typeof input.id !== "string" || !/^[a-f0-9-]{16,80}$/i.test(input.id) || !["once", "session", "deny"].includes(String(input.decision))) {
    return NextResponse.json({ error: "Invalid permission response" }, { status: 400 });
  }
  const ok = resolvePermission({ id: input.id, userId: user.id, decision: input.decision as "once" | "session" | "deny" });
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "This permission has expired or belongs to another session." }, { status: 404 });
}
