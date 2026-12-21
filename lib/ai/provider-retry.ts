type RetryOptions = {
  attempts?: number;
  maxWaitMs?: number;
  onRetry?: (delayMs: number, attempt: number) => void;
};

const DEFAULT_ATTEMPTS = 4;
const DEFAULT_MAX_WAIT_MS = 5 * 60 * 1000;

function parseDurationMs(value: string): number | undefined {
  const match = value.match(/(?:in\s+)?(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|seconds?|m|minutes?|h|hours?)/i);
  if (!match) return undefined;
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const multiplier = unit.startsWith("ms") ? 1 : unit.startsWith("s") ? 1000 : unit.startsWith("m") ? 60_000 : 3_600_000;
  return Math.max(0, amount * multiplier);
}

async function providerRetryDelay(response: Response, attempt: number): Promise<number> {
  const retryAfter = response.headers.get("retry-after")?.trim();
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
    const date = Date.parse(retryAfter);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  }

  try {
    const body = await response.clone().json() as { error?: { retryAtMs?: unknown; retry_after?: unknown; message?: unknown } };
    const error = body?.error;
    if (typeof error?.retryAtMs === "number" && Number.isFinite(error.retryAtMs)) return Math.max(0, error.retryAtMs - Date.now());
    if (typeof error?.retry_after === "number" && Number.isFinite(error.retry_after)) return Math.max(0, error.retry_after * 1000);
    if (typeof error?.message === "string") {
      const messageDelay = parseDurationMs(error.message);
      if (messageDelay !== undefined) return messageDelay;
      if (/under\s+a\s+minute|less\s+than\s+a\s+minute/i.test(error.message)) return 60_000;
    }
  } catch {
    // An absent or non-JSON error body uses bounded exponential backoff.
  }
  return Math.min(30_000, 1000 * 2 ** attempt + Math.floor(Math.random() * 250));
}

const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason ?? new Error("Request aborted."));
  const timer = setTimeout(() => {
    signal?.removeEventListener("abort", abort);
    resolve();
  }, ms);
  const abort = () => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    reject(signal?.reason ?? new Error("Request aborted."));
  };
  signal?.addEventListener("abort", abort, { once: true });
});

export async function fetchProviderWithRetry(
  request: () => Promise<Response>,
  options: RetryOptions & { signal?: AbortSignal } = {},
): Promise<Response> {
  const attempts = Math.max(1, options.attempts ?? DEFAULT_ATTEMPTS);
  const maxWaitMs = Math.max(0, options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS);
  let totalWaitMs = 0;
  let lastError: unknown;

  for (let attempt = 0; attempt < attempts; attempt++) {
    if (options.signal?.aborted) throw options.signal.reason ?? new Error("Request aborted.");
    let response: Response;
    try {
      response = await request();
    } catch (error) {
      if (options.signal?.aborted) throw error;
      lastError = error;
      if (attempt === attempts - 1) throw error;
      const delayMs = Math.min(1000 * 2 ** attempt, Math.max(0, maxWaitMs - totalWaitMs));
      if (delayMs <= 0) throw error;
      options.onRetry?.(delayMs, attempt + 1);
      totalWaitMs += delayMs;
      await wait(delayMs, options.signal);
      continue;
    }

    if (response.ok || !(response.status === 408 || response.status === 429 || response.status >= 500)) return response;
    if (attempt === attempts - 1) return response;

    const delayMs = await providerRetryDelay(response, attempt);
    const remainingMs = Math.max(0, maxWaitMs - totalWaitMs);
    if (delayMs > remainingMs || remainingMs <= 0) return response;
    options.onRetry?.(delayMs, attempt + 1);
    totalWaitMs += delayMs;
    await wait(delayMs, options.signal);
  }

  if (lastError instanceof Error) throw lastError;
  throw new Error("The provider request could not be completed.");
}
