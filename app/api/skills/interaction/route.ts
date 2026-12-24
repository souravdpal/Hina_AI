import { getSessionUser } from "@/lib/auth/session";
import { submitSkillInteraction } from "@/lib/ai/skills";

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "Sign in to answer Dione's question." }, { status: 401 });

  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (new URL(origin).origin !== new URL(request.url).origin) return Response.json({ error: "This interaction came from another site." }, { status: 403 });
    } catch {
      return Response.json({ error: "Invalid request origin." }, { status: 403 });
    }
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "A response is required." }, { status: 400 });
  const input = body as Record<string, unknown>;
  if (typeof input.runId !== "string" || typeof input.requestId !== "string" || !("value" in input)) {
    return Response.json({ error: "The interactive request is missing its identifiers or answer." }, { status: 400 });
  }
  let encoded: string;
  try {
    encoded = JSON.stringify(input.value);
  } catch {
    return Response.json({ error: "The answer must be JSON-compatible." }, { status: 400 });
  }
  if (encoded.length > 10_000) return Response.json({ error: "The answer is too long." }, { status: 413 });
  if (!submitSkillInteraction(input.runId, input.requestId, user.id, input.value)) {
    return Response.json({ error: "This question is no longer waiting for an answer." }, { status: 409 });
  }
  return Response.json({ ok: true });
}
