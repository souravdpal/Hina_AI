import { fetchProviderWithRetry } from "@/lib/ai/provider-retry";

export interface RetryOptions {
  timeoutMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
}

export async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  options: RetryOptions = {},
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? 9_000;
  const maxRetries = options.maxRetries ?? 2;

  return fetchProviderWithRetry(() => fetch(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  }), {
    attempts: maxRetries + 1,
    maxWaitMs: 90_000,
    signal: init.signal ?? undefined,
  });
}
