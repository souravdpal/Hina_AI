import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getSettings } from "@/lib/setting/settings";
import { getSkillRegistry, runSkillFunction } from "@/lib/ai/skills";
import type { ChatStreamEvent } from "@/interface/chat";

export const maxDuration = 600;

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Sign in to open the Skills Playground." }, { status: 401 });
  const skills = await getSkillRegistry();
  return NextResponse.json({ skills: skills.filter((skill) => skill.executable && skill.functions.length > 0) }, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Sign in to run a skill." }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Provide a skill id, function name, and JSON arguments." }, { status: 400 });
  }

  const input = body as Record<string, unknown>;
  const skillId = typeof input.skillId === "string" ? input.skillId : "";
  const functionName = typeof input.functionName === "string" ? input.functionName : "";
  const args = input.arguments ?? {};
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(skillId) || !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(functionName)) {
    return NextResponse.json({ error: "Choose a registered skill function." }, { status: 400 });
  }
  if (!args || typeof args !== "object" || Array.isArray(args) || JSON.stringify(args).length > 10_000) {
    return NextResponse.json({ error: "Arguments must be a JSON object of 10 KB or less." }, { status: 400 });
  }

  const registry = await getSkillRegistry();
  const skill = registry.find((item) => item.id === skillId && item.executable && item.functions.some((fn) => fn.name === functionName));
  if (!skill) return NextResponse.json({ error: "That function is not documented in the selected skill." }, { status: 404 });
  const mode = skill.mode === "all" ? "agentic" : skill.mode;
  const settings = await getSettings(user.id);
  const playerStoragePath = settings.ok ? settings.playerStoragePath : "";

  const encoder = new TextEncoder();
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: ChatStreamEvent) => {
        if (cancelled) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          cancelled = true;
        }
      };

      void (async () => {
        try {
          send({ type: "status", message: `Running ${skill.name} · ${functionName}` });
          const output = await runSkillFunction(mode, skillId, functionName, args, send, playerStoragePath, user.id);
          let result: unknown;
          try {
            const envelope = JSON.parse(output) as { ok?: boolean; error?: string; result?: unknown };
            if (envelope.ok === false || typeof envelope.error === "string") {
              send({ type: "error", error: envelope.error || "The skill could not complete." });
              return;
            }
            result = envelope.result;
          } catch {
            result = output;
          }
          send({ type: "done", response: JSON.stringify(result ?? null, null, 2) });
        } catch (error) {
          send({ type: "error", error: error instanceof Error ? error.message : "The skill could not complete." });
        } finally {
          if (!cancelled) controller.close();
        }
      })();
    },
    cancel() {
      cancelled = true;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
