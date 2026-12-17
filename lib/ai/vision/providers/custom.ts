import { fetchWithRetry } from "./retry";
import { normalizeProviderResults } from "./normalize";
import type { ImageSearchProvider } from "./types";

export function createCustomImageProvider(endpointValue: string, apiKey: string): ImageSearchProvider {
  return {
    id: "custom",
    name: "Custom Image Search",
    requiresCredentials: false,
    isConfigured() {
      return Boolean(endpointValue.trim());
    },
    async search({ query, spec, limit, page = 1 }) {
      const endpoint = new URL(endpointValue);
      if (endpoint.protocol !== "https:" && endpoint.hostname !== "localhost" && endpoint.hostname !== "127.0.0.1") {
        throw new Error("Custom image search must use HTTPS.");
      }
      if (!endpoint.pathname.endsWith("/search")) {
        endpoint.pathname = `${endpoint.pathname.replace(/\/$/, "")}/search`;
      }
      const response = await fetchWithRetry(endpoint.href, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          query,
          max_results: limit,
          page,
          kind: "images",
          topic: "images",
          spec,
        }),
      }, { timeoutMs: 12_000, maxRetries: 1 });
      if (!response.ok) {
        throw new Error(`Custom image search returned HTTP ${response.status}.`);
      }
      return {
        provider: "Custom image search",
        results: normalizeProviderResults(await response.json(), { provider: "Custom image search", providerId: "custom" }),
      };
    },
  };
}
