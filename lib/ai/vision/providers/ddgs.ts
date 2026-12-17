import { runSkillFunction } from "@/lib/ai/skills";
import { normalizeProviderResults } from "./normalize";
import type { ImageSearchProvider } from "./types";

export const ddgsImageProvider: ImageSearchProvider = {
  id: "ddgs",
  name: "DuckDuckGo / Bing Web Images",
  requiresCredentials: false,
  isConfigured() {
    return process.env.HINA_DISABLE_DDGS !== "1";
  },
  async search({ query, spec, limit, page = 1 }) {
    const requested = Math.min(90, Math.max(limit, limit * Math.min(3, page)));
    const raw = await runSkillFunction("live", "web", "search_images", {
      query: query.slice(0, 256),
      max_results: requested,
      safesearch: "moderate",
      backend: "all",
      size: spec.minimumWidth >= 1800 ? "Wallpaper" : "Large",
      type_image: "photo",
      ...(spec.orientation
        ? { layout: spec.orientation === "tall" ? "Tall" : spec.orientation === "wide" ? "Wide" : "Square" }
        : {}),
    });
    const bridge = JSON.parse(raw) as Record<string, unknown>;
    if (bridge.ok !== true) {
      throw new Error(typeof bridge.error === "string" ? bridge.error : "The image search provider failed.");
    }
    const result = bridge.result as Record<string, unknown> | undefined;
    if (!result || result.ok === false) {
      throw new Error(typeof result?.error === "string" ? result.error : "The image provider returned no result payload.");
    }
    return {
      provider: "DuckDuckGo + Bing images",
      results: normalizeProviderResults(result, { provider: "DuckDuckGo + Bing images", providerId: "ddgs" }),
    };
  },
};
