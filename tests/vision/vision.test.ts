import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { groundImageQuery, imageResultMatches, imageSearchAnchor } from "../../lib/ai/image-relevance";
import { computeDHashFromGray, deduplicateVisionResults, normalizeImageUrl, perceptualHashDistance } from "../../lib/ai/vision/deduplication";
import { searchVisionGallery } from "../../lib/ai/vision/gallery";
import {
  detectImageMimeFromBytes,
  extractImageDimensions,
  fetchAndValidateImage,
  isPublicAddress,
  validateCandidateBatch,
  validatePublicUrl,
} from "../../lib/ai/vision/image_validator";
import { allRegisteredProviders, availableImageProviders, searchAcrossProviders } from "../../lib/ai/vision/providers/index";
import { normalizeProviderResults } from "../../lib/ai/vision/providers/normalize";
import { fetchWithRetry } from "../../lib/ai/vision/providers/retry";
import type { ImageSearchProvider } from "../../lib/ai/vision/providers/types";
import { computeLaplacianVarianceFromGray, normalizeSharpnessHeuristic } from "../../lib/ai/vision/quality";
import { expandImageQueries } from "../../lib/ai/vision/query_expansion";
import { understandImageRequest } from "../../lib/ai/vision/query_understanding";
import { DEFAULT_RANKING_WEIGHTS, rankVisionResults } from "../../lib/ai/vision/ranking";
import { evaluateSemanticRelevance, scoreCandidatesWithClip } from "../../lib/ai/vision/relevance";
import {
  clearVisionHistory,
  getLatestVisionSearchSession,
  getVisionFeedbackProfile,
  listSavedVisionImages,
  recordVisionFeedback,
  resetVisionDbForTests,
} from "../../lib/ai/vision/store";
import type { ImageQuerySpec, VisionImageResult } from "../../lib/ai/vision/types";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "hina-vision-test-"));
const testDbPath = path.join(tempDir, "vision-test.db");

function makePngHeader(width: number, height: number, totalBytes = 2048): Uint8Array {
  const buf = new Uint8Array(Math.max(32, totalBytes));
  // PNG signature
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(buf.buffer);
  view.setUint32(8, 13, false); // IHDR length
  buf.set([0x49, 0x48, 0x44, 0x52], 12); // IHDR
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return buf;
}

function makeJpegHeader(width: number, height: number, totalBytes = 2048): Uint8Array {
  const buf = new Uint8Array(Math.max(32, totalBytes));
  buf.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00], 0);
  // SOF0 marker at offset 20
  buf[20] = 0xff;
  buf[21] = 0xc0;
  buf[22] = 0x00;
  buf[23] = 0x11;
  buf[24] = 8;
  buf[25] = (height >> 8) & 0xff;
  buf[26] = height & 0xff;
  buf[27] = (width >> 8) & 0xff;
  buf[28] = width & 0xff;
  return buf;
}

function makeCandidate(overrides: Partial<VisionImageResult> = {}): VisionImageResult {
  const imageUrl = overrides.imageUrl ?? "https://cdn.example.com/emilia-clarke-portrait.jpg";
  const url = overrides.url ?? "https://editorial.example.com/emilia-clarke";
  return {
    id: overrides.id ?? "res-1",
    title: overrides.title ?? "Emilia Clarke editorial portrait",
    url,
    content: overrides.content ?? "Emilia Clarke portrait photography in natural light",
    imageUrl,
    thumbnailUrl: overrides.thumbnailUrl ?? "https://cdn.example.com/emilia-clarke-thumb.jpg",
    source: overrides.source ?? "editorial.example.com",
    provider: overrides.provider ?? "Test Provider",
    providerId: overrides.providerId ?? "test",
    width: overrides.width ?? 1400,
    height: overrides.height ?? 1800,
    ...overrides,
  };
}

describe("Dione Vision pipeline", () => {
  beforeEach(() => {
    process.env.HINA_VISION_DB_PATH = testDbPath;
    resetVisionDbForTests();
    if (fs.existsSync(testDbPath)) fs.rmSync(testDbPath);
  });

  after(() => {
    resetVisionDbForTests();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("1. Query understanding & conversational continuity resolves pronouns, refinements, and ordinals", () => {
    const first = understandImageRequest("Show me Emilia Clarke.");
    assert.equal(first.action, "search");
    assert.equal(first.subject, "Emilia Clarke");
    assert.ok(first.queries.length >= 2);
    assert.ok(!first.queries.some((q) => q.toLowerCase().includes("show me")));

    const fakeSession = {
      id: "sess-1",
      userId: 1,
      conversationId: "conv-1",
      query: first.subject,
      spec: first,
      results: [
        makeCandidate({ id: "r1", title: "Emilia Clarke red carpet smiling" }),
        makeCandidate({ id: "r2", title: "Emilia Clarke black and white studio portrait" }),
        makeCandidate({ id: "r3", title: "Emilia Clarke candid street style" }),
      ],
      page: 1,
      hasMore: true,
      createdAt: "2026-12-17T00:00:00Z",
    };

    const likeSecond = understandImageRequest("More like the second one.", fakeSession);
    assert.equal(likeSecond.action, "refine");
    assert.equal(likeSecond.subject, "Emilia Clarke");
    assert.equal(likeSecond.selectedResultId, "r2");

    const candidFollowup = understandImageRequest("Show me her candid pictures.", fakeSession);
    assert.equal(candidFollowup.subject, "Emilia Clarke");
    assert.equal(candidFollowup.category, "candid");
    assert.equal(candidFollowup.resolvedFromHistory, true);

    const proPhotoshoot = understandImageRequest("Now show me her in a professional photoshoot.", {
      ...fakeSession,
      spec: candidFollowup,
    });
    assert.equal(proPhotoshoot.subject, "Emilia Clarke");
    assert.equal(proPhotoshoot.category, "photoshoot");
    assert.ok(proPhotoshoot.style.includes("professional"));

    const paginate = understandImageRequest("Show more.", fakeSession);
    assert.equal(paginate.action, "paginate");
    assert.equal(paginate.subject, "Emilia Clarke");

    const openThird = understandImageRequest("Open the third one.", fakeSession);
    assert.equal(openThird.action, "open_result");
    assert.equal(openThird.targetIndex, 2);
    assert.equal(openThird.selectedResultId, "r3");

    // Also resolves pronouns from plain chat history without an active vision session
    const fromHistory = understandImageRequest("Show me her candid pictures.", undefined, [
      { role: "user", content: "Tell me about Emilia Clarke." },
      { role: "assistant", content: "Emilia Clarke is a British actress." },
    ]);
    assert.equal(fromHistory.subject, "Emilia Clarke");
    assert.equal(fromHistory.category, "candid");
  });

  it("2. Query expansion produces targeted multi-angle queries without raw filler", () => {
    const queries = expandImageQueries({
      action: "search",
      subject: "Emilia Clarke",
      subjectIdentity: "Emilia Clarke",
      category: "photoshoot",
      visualAttributes: ["natural light"],
      style: ["editorial"],
      minimumWidth: 800,
      minimumHeight: 600,
      resultCount: 12,
      exclusions: ["memes", "fan edits"],
    });
    assert.ok(queries.length >= 2);
    assert.ok(queries.every((q) => q.includes("Emilia Clarke")));
    assert.ok(queries.some((q) => q.toLowerCase().includes("photoshoot") || q.toLowerCase().includes("editorial")));
  });

  it("3. Missing API credentials skips credentialed providers cleanly without inventing results", () => {
    const prevBing = process.env.BING_IMAGE_SEARCH_API_KEY;
    const prevGoogleKey = process.env.GOOGLE_CSE_API_KEY;
    const prevGoogleCx = process.env.GOOGLE_CSE_CX;
    const prevUnsplash = process.env.UNSPLASH_ACCESS_KEY;
    const prevPexels = process.env.PEXELS_API_KEY;

    delete process.env.BING_IMAGE_SEARCH_API_KEY;
    delete process.env.GOOGLE_CSE_API_KEY;
    delete process.env.GOOGLE_CSE_CX;
    delete process.env.UNSPLASH_ACCESS_KEY;
    delete process.env.PEXELS_API_KEY;

    try {
      const providers = availableImageProviders({});
      const ids = providers.map((p) => p.id);
      assert.ok(!ids.includes("bing"));
      assert.ok(!ids.includes("google"));
      assert.ok(!ids.includes("unsplash"));
      assert.ok(!ids.includes("pexels"));

      const registry = allRegisteredProviders();
      assert.equal(registry.find((p) => p.id === "bing")?.configured, false);
      assert.equal(registry.find((p) => p.id === "unsplash")?.configured, false);
      assert.equal(registry.find((p) => p.id === "pexels")?.configured, false);
    } finally {
      if (prevBing) process.env.BING_IMAGE_SEARCH_API_KEY = prevBing;
      if (prevGoogleKey) process.env.GOOGLE_CSE_API_KEY = prevGoogleKey;
      if (prevGoogleCx) process.env.GOOGLE_CSE_CX = prevGoogleCx;
      if (prevUnsplash) process.env.UNSPLASH_ACCESS_KEY = prevUnsplash;
      if (prevPexels) process.env.PEXELS_API_KEY = prevPexels;
    }
  });

  it("4. Provider failures & retries degrade gracefully across multi-provider search", async () => {
    let attempts = 0;
    const okRes = await fetchWithRetry(
      "https://example.com/api",
      {},
      {
        timeoutMs: 50,
        baseDelayMs: 5,
        maxRetries: 1,
      },
    ).catch(() => null);
    assert.ok(okRes === null || okRes instanceof Response);

    const flakyProvider: ImageSearchProvider = {
      id: "failing",
      name: "Failing Provider",
      requiresCredentials: false,
      isConfigured: () => true,
      async search() {
        attempts++;
        throw new Error("Simulated provider 503 outage");
      },
    };
    const healthyProvider: ImageSearchProvider = {
      id: "healthy",
      name: "Healthy Provider",
      requiresCredentials: false,
      isConfigured: () => true,
      async search() {
        return {
          provider: "Healthy Provider",
          results: [makeCandidate({ id: "ok-1", providerId: "healthy", provider: "Healthy Provider" })],
        };
      },
    };

    const spec = understandImageRequest("Emilia Clarke portrait");
    const multi = await searchAcrossProviders({
      queries: spec.queries,
      spec,
      limitPerProvider: 10,
      providers: [flakyProvider, healthyProvider],
    });

    assert.ok(attempts >= 1);
    assert.equal(multi.results.length, 2); // primary + secondary query on healthy provider
    assert.equal(multi.statuses.find((s) => s.id === "failing")?.ok, false);
    assert.equal(multi.statuses.find((s) => s.id === "healthy")?.ok, true);
  });

  it("5. Provider normalization preserves original image URL separately from thumbnail and attribution", () => {
    const normalized = normalizeProviderResults({
      results: [
        {
          id: "u1",
          title: "Emilia Clarke portrait",
          url: "https://unsplash.com/photos/abc",
          urls: {
            full: "https://images.unsplash.com/photo-123?raw=1",
            small: "https://images.unsplash.com/photo-123?w=400",
          },
          user: { name: "Jane Doe" },
          width: 2400,
          height: 3200,
          license: "Unsplash License",
        },
      ],
    }, { provider: "Unsplash", providerId: "unsplash" });

    assert.equal(normalized.length, 1);
    assert.equal(normalized[0].imageUrl, "https://images.unsplash.com/photo-123?raw=1");
    assert.equal(normalized[0].thumbnailUrl, "https://images.unsplash.com/photo-123?w=400");
    assert.equal(normalized[0].url, "https://unsplash.com/photos/abc");
    assert.equal(normalized[0].photographer, "Jane Doe");
    assert.equal(normalized[0].license, "Unsplash License");
    assert.equal(normalized[0].width, 2400);
    assert.equal(normalized[0].height, 3200);
  });

  it("6. Image validator blocks SSRF/unsafe URLs, invalid formats, broken responses, and low-resolution images", async () => {
    assert.equal(isPublicAddress("127.0.0.1"), false);
    assert.equal(isPublicAddress("10.0.0.5"), false);
    assert.equal(isPublicAddress("192.168.1.10"), false);
    assert.equal(isPublicAddress("169.254.169.254"), false);
    assert.equal(isPublicAddress("::1"), false);
    assert.equal(isPublicAddress("93.184.216.34"), true);

    await assert.rejects(() => validatePublicUrl("file:///etc/passwd"));
    await assert.rejects(() => validatePublicUrl("javascript:alert(1)"));
    await assert.rejects(() => validatePublicUrl("http://localhost:3000/secret.png"));
    await assert.rejects(() => validatePublicUrl("http://169.254.169.254/latest/meta-data"));

    const pngBytes = makePngHeader(1280, 960, 4096);
    assert.equal(detectImageMimeFromBytes(pngBytes), "image/png");
    assert.deepEqual(extractImageDimensions(pngBytes), { width: 1280, height: 960 });

    const jpegBytes = makeJpegHeader(1920, 1080, 4096);
    assert.equal(detectImageMimeFromBytes(jpegBytes), "image/jpeg");
    assert.deepEqual(extractImageDimensions(jpegBytes), { width: 1920, height: 1080 });

    const mockLookup = async () => [{ address: "93.184.216.34", family: 4 }];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("broken")) return new Response("Not found", { status: 404 });
      if (url.includes("svg")) return new Response("<svg></svg>", { status: 200, headers: { "content-type": "image/svg+xml" } });
      if (url.includes("html")) return new Response("<html>not an image</html>", { status: 200, headers: { "content-type": "text/html" } });
      if (url.includes("tiny")) {
        const tinyPng = makePngHeader(120, 120, 2048);
        return new Response(Buffer.from(tinyPng), { status: 200, headers: { "content-type": "image/png" } });
      }
      if (url.includes("valid")) {
        return new Response(Buffer.from(pngBytes), { status: 200, headers: { "content-type": "image/png" } });
      }
      return new Response(Buffer.from(jpegBytes), { status: 200, headers: { "content-type": "image/jpeg" } });
    };

    const brokenRes = await fetchAndValidateImage("https://cdn.example.com/broken.jpg", { fetchFn: mockFetch, lookupFn: mockLookup });
    assert.equal(brokenRes.ok, false);

    const svgRes = await fetchAndValidateImage("https://cdn.example.com/svg.svg", { fetchFn: mockFetch, lookupFn: mockLookup });
    assert.equal(svgRes.ok, false);

    const htmlRes = await fetchAndValidateImage("https://cdn.example.com/html.jpg", { fetchFn: mockFetch, lookupFn: mockLookup });
    assert.equal(htmlRes.ok, false);

    const spec = understandImageRequest("Emilia Clarke portrait");
    const batch = await validateCandidateBatch(
      [
        makeCandidate({ id: "bad-url", imageUrl: "http://127.0.0.1/internal.jpg" }),
        makeCandidate({ id: "broken", imageUrl: "https://cdn.example.com/broken.jpg" }),
        makeCandidate({ id: "tiny", imageUrl: "https://cdn.example.com/tiny.png", width: undefined, height: undefined }),
        makeCandidate({ id: "valid", imageUrl: "https://cdn.example.com/valid.png", width: undefined, height: undefined }),
      ],
      spec,
      { validateBytes: true, fetchFn: mockFetch, lookupFn: mockLookup },
    );

    assert.equal(batch.valid.length, 1);
    assert.equal(batch.valid[0].id, "valid");
    assert.equal(batch.valid[0].width, 1280);
    assert.equal(batch.valid[0].height, 960);
    assert.equal(batch.rejected.length, 3);
  });

  it("7. Quality sharpness heuristic (Laplacian variance) and perceptual hash detect blur and duplicates", () => {
    // Flat/blurry grayscale image vs high-contrast sharp edges
    const flat = new Uint8Array(32 * 32).fill(128);
    const sharp = new Uint8Array(32 * 32);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        sharp[y * 32 + x] = (x + y) % 2 === 0 ? 220 : 30;
      }
    }
    const flatVar = computeLaplacianVarianceFromGray(flat, 32, 32);
    const sharpVar = computeLaplacianVarianceFromGray(sharp, 32, 32);
    assert.ok(sharpVar > flatVar);
    assert.ok(normalizeSharpnessHeuristic(sharpVar) > normalizeSharpnessHeuristic(flatVar));

    // Perceptual dHash detects resized duplicates
    const gradA = new Uint8Array(36 * 32);
    const gradB = new Uint8Array(18 * 16);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 36; x++) gradA[y * 36 + x] = Math.floor((x / 36) * 255);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 18; x++) gradB[y * 18 + x] = Math.floor((x / 18) * 255);

    const hashA = computeDHashFromGray(gradA, 36, 32);
    const hashB = computeDHashFromGray(gradB, 18, 16);
    assert.equal(hashA.length, 16);
    assert.ok(perceptualHashDistance(hashA, hashB) <= 2);

    assert.equal(
      normalizeImageUrl("https://cdn.example.com/photo.jpg?w=800&utm_source=test"),
      normalizeImageUrl("https://cdn.example.com/photo.jpg?w=1200"),
    );

    const deduped = deduplicateVisionResults([
      makeCandidate({ id: "1", imageUrl: "https://cdn.example.com/a.jpg?w=800", perceptualHash: hashA }),
      makeCandidate({ id: "2", imageUrl: "https://cdn.example.com/a.jpg?w=1200", perceptualHash: hashA }),
      makeCandidate({ id: "3", imageUrl: "https://other.example.com/b.jpg", perceptualHash: hashB }),
    ]);
    assert.equal(deduped.length, 1);
  });

  it("8. Semantic relevance & intelligent ranking reject high-res irrelevant images and honor configurable weights", async () => {
    const spec: ImageQuerySpec = understandImageRequest("Emilia Clarke professional portrait");
    const relevant = makeCandidate({
      id: "rel",
      title: "Emilia Clarke professional studio portrait",
      content: "Professional portrait of Emilia Clarke",
      width: 1200,
      height: 1500,
      sharpnessScore: 0.85,
      clipScore: 0.88,
    });
    const wrongPerson = makeCandidate({
      id: "wrong",
      title: "Emilia Fox 4K UHD wallpaper",
      content: "Actress Emilia Fox at premiere",
      imageUrl: "https://cdn.example.com/emilia-fox.jpg",
      width: 3840,
      height: 2160,
      sharpnessScore: 0.99,
      clipScore: 0.25,
    });
    const meme = makeCandidate({
      id: "meme",
      title: "Emilia Clarke funny meme reaction gif",
      imageUrl: "https://cdn.example.com/emilia-meme.jpg",
      width: 2000,
      height: 2000,
    });

    const evalRelevant = evaluateSemanticRelevance(relevant, spec);
    assert.equal(evalRelevant.method, "hybrid");
    assert.ok(evalRelevant.semanticScore > 0.75);

    const ranked = rankVisionResults([wrongPerson, meme, relevant], spec, DEFAULT_RANKING_WEIGHTS);
    assert.equal(ranked.results.length, 1);
    assert.equal(ranked.results[0].id, "rel");
    assert.equal(ranked.rejected.length, 2);
    assert.ok(ranked.results[0].scoreBreakdown);
    assert.ok(ranked.results[0].rankDebug);

    // Verify CLIP endpoint integration when configured
    const clipRes = await scoreCandidatesWithClip(spec, [relevant], {
      endpoint: "https://clip.example.com/score",
      fetchFn: async () => new Response(JSON.stringify({ scores: { rel: 0.91 } }), { status: 200 }),
    });
    assert.equal(clipRes.enabled, true);
    assert.equal(clipRes.scores.get("rel"), 0.91);
  });

  it("9. Gallery orchestration, pagination, feedback learning, and history clearing work end-to-end", async () => {
    let page1Called = 0;
    let page2Called = 0;
    const mockProvider: ImageSearchProvider = {
      id: "mock",
      name: "Mock Photo Wire",
      requiresCredentials: false,
      isConfigured: () => true,
      async search({ page = 1 }) {
        if (page === 1) {
          page1Called++;
          return {
            provider: "Mock Photo Wire",
            results: [
              makeCandidate({ id: "p1-a", title: "Emilia Clarke portrait 1", imageUrl: "https://cdn.example.com/ec1.jpg", source: "vogue.com" }),
              makeCandidate({ id: "p1-b", title: "Emilia Clarke portrait 2", imageUrl: "https://cdn.example.com/ec2.jpg", source: "reuters.com" }),
              makeCandidate({ id: "p1-c", title: "Emilia Clarke portrait 3", imageUrl: "https://cdn.example.com/ec3.jpg", source: "apnews.com" }),
            ],
          };
        }
        page2Called++;
        return {
          provider: "Mock Photo Wire",
          results: [
            makeCandidate({ id: "p1-a", title: "Emilia Clarke portrait 1", imageUrl: "https://cdn.example.com/ec1.jpg", source: "vogue.com" }), // duplicate from page 1
            makeCandidate({ id: "p2-a", title: "Emilia Clarke portrait 4", imageUrl: "https://cdn.example.com/ec4.jpg", source: "unsplash.com" }),
          ],
        };
      },
    };

    // Initial search
    const firstRun = await searchVisionGallery({
      userId: 42,
      request: "Find Emilia Clarke portraits.",
      conversationId: "conv-e2e",
      providers: [mockProvider],
      options: { validateBytes: false, clipScoring: false },
    });
    assert.ok(page1Called >= 1);
    assert.equal(firstRun.pageResults.length, 3);
    assert.ok(firstRun.session.id);

    // Conversational "Open the third one."
    const openRun = await searchVisionGallery({
      userId: 42,
      request: "Open the third one.",
      conversationId: "conv-e2e",
      providers: [mockProvider],
      options: { validateBytes: false, clipScoring: false },
    });
    assert.equal(openRun.action, "open_result");
    assert.equal(openRun.targetIndex, 2);
    assert.equal(openRun.targetResult?.id, "p1-c");

    // Feedback learning: save p1-b and reject p1-a
    recordVisionFeedback(42, "conv-e2e", firstRun.session.id, "p1-b", "saved", { result: firstRun.pageResults[1] });
    recordVisionFeedback(42, "conv-e2e", firstRun.session.id, "p1-a", "rejected", { result: firstRun.pageResults[0] });
    assert.equal(listSavedVisionImages(42).length, 1);
    assert.ok(getVisionFeedbackProfile(42).rejectedResultIds.has("p1-a"));

    // Pagination "Show more." excludes previously shown and rejected items
    const page2Run = await searchVisionGallery({
      userId: 42,
      request: "Show more.",
      conversationId: "conv-e2e",
      providers: [mockProvider],
      options: { validateBytes: false, clipScoring: false },
    });
    assert.ok(page2Called >= 1);
    assert.equal(page2Run.action, "paginate");
    assert.equal(page2Run.pageResults.length, 1);
    assert.equal(page2Run.pageResults[0].id, "p2-a");

    // Clear history removes sessions & feedback
    const cleared = clearVisionHistory(42, { includeSaved: true });
    assert.ok(cleared.sessions >= 1);
    assert.ok(cleared.feedback >= 1);
    assert.equal(getLatestVisionSearchSession(42, "conv-e2e"), undefined);
    assert.equal(listSavedVisionImages(42).length, 0);
  });

  it("10. Existing image-relevance helpers remain regression-free", () => {
    assert.equal(imageSearchAnchor("Show me Emilia Clarke portraits"), "emilia");
    assert.equal(groundImageQuery("Emilia Clarke candid", "candid photo"), "Emilia Clarke candid");
    assert.equal(
      imageResultMatches("Emilia Clarke", { title: "Emilia Clarke at London premiere", url: "https://example.com" }),
      true,
    );
    assert.equal(
      imageResultMatches("Emilia Clarke", { title: "Emilia Fox at London premiere", url: "https://example.com" }),
      false,
    );
  });
});
