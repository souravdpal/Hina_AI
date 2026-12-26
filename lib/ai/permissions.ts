import { randomUUID } from "node:crypto";
import type { ChatStreamEvent } from "@/interface/chat";

type Decision = "once" | "session" | "deny";
type Pending = { userId: number; resolve: (decision: Decision) => void; timer: ReturnType<typeof setTimeout>; sessionKey: string; actionKey: string; signal?: AbortSignal; abort?: () => void };
type Runtime = typeof globalThis & { __hinaPendingPermissions?: Map<string, Pending>; __hinaPermissionGrants?: Set<string> };
const runtime = globalThis as Runtime;
const pending = (runtime.__hinaPendingPermissions ??= new Map());
const grants = (runtime.__hinaPermissionGrants ??= new Set());

function grantKey(userId: number, sessionKey: string, actionKey: string) {
  return `${userId}:${sessionKey}:${actionKey}`;
}

export async function requestPermission(input: {
  userId: number;
  sessionKey: string;
  actionKey: string;
  action: string;
  commandOrPath: string;
  risk: "low" | "medium" | "high";
  onEvent?: (event: ChatStreamEvent) => void;
  signal?: AbortSignal;
}): Promise<boolean> {
  if (input.signal?.aborted) return false;
  if (grants.has(grantKey(input.userId, input.sessionKey, input.actionKey))) return true;
  const id = randomUUID();
  let abortHandler: (() => void) | undefined;
  const decision = await new Promise<Decision>((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      input.signal?.removeEventListener("abort", abort);
      resolve("deny");
    }, 5 * 60_000);
    const abort = () => {
      clearTimeout(timer);
      pending.delete(id);
      resolve("deny");
    };
    abortHandler = abort;
    pending.set(id, { userId: input.userId, resolve, timer, sessionKey: input.sessionKey, actionKey: input.actionKey, signal: input.signal, abort });
    input.signal?.addEventListener("abort", abort, { once: true });
    input.onEvent?.({ type: "permission_request", id, title: "Dione needs your approval", action: input.action, commandOrPath: input.commandOrPath.slice(0, 2000), risk: input.risk, scope: "once" });
  });
  if (abortHandler) input.signal?.removeEventListener("abort", abortHandler);
  if (decision === "session") grants.add(grantKey(input.userId, input.sessionKey, input.actionKey));
  return decision === "once" || decision === "session";
}

export function resolvePermission(input: { id: string; userId: number; decision: Decision }): boolean {
  const request = pending.get(input.id);
  if (!request || request.userId !== input.userId) return false;
  clearTimeout(request.timer);
  pending.delete(input.id);
  if (request.abort) request.signal?.removeEventListener("abort", request.abort);
  request.resolve(input.decision);
  return true;
}
