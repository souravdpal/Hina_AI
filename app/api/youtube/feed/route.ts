import { NextResponse } from "next/server";
import { spawn } from "node:child_process";
import path from "node:path";

type FeedType =
  | "recommended"
  | "subs"
  | "history"
  | "watchlater"
  | "liked"
  | "playlists"
  | "search"
  | "playlist";

const FEED_URLS: Record<Exclude<FeedType, "search" | "playlist">, string> = {
  recommended: ":ytrecommended",
  subs: ":ytsubs",
  history: ":ythistory",
  watchlater: ":ytwatchlater",
  liked: "https://www.youtube.com/playlist?list=LL",
  playlists: "https://www.youtube.com/feed/playlists",
};

const BROWSER_ORDER = [
  "chrome+gnomekeyring",
  "chrome+kwallet6",
  "chrome+kwallet5",
  "chrome",
  "firefox",
  "brave",
  "chromium",
  "edge",
  "vivaldi",
  "opera",
];

const CACHE_TTL_MS = 30 * 60 * 1000;
let cachedBrowser: { name: string; verifiedAt: number } | null = null;

function runYtDlp(
  browser: string,
  target: string,
  limit: number
): Promise<{ code: number; stdout: string; stderr: string }> {
  const bin = path.join(process.cwd(), ".venv", "bin", "yt-dlp");
  return new Promise((resolve) => {
    const proc = spawn(
      bin,
      [
        "--cookies-from-browser",
        browser,
        "--flat-playlist",
        "--playlist-end",
        String(limit),
        "-J",
        "--no-warnings",
        target,
      ],
      { shell: false }
    );
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => proc.kill("SIGTERM"), 24000);
    proc.stdout.on("data", (d) => (stdout += d.toString()));
    proc.stderr.on("data", (d) => (stderr += d.toString()));
    proc.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

function fmtDuration(sec?: number | null): string {
  if (!sec || sec <= 0) return "";
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`
    : `${m}:${String(r).padStart(2, "0")}`;
}

function pickThumb(e: Record<string, unknown>, fallbackId: string, isPlaylist: boolean): string {
  const thumbs = e.thumbnails;
  if (Array.isArray(thumbs) && thumbs.length > 0) {
    const last = thumbs[thumbs.length - 1] as Record<string, unknown> | undefined;
    if (last && typeof last.url === "string" && last.url) return last.url;
  }
  return isPlaylist ? "" : `https://i.ytimg.com/vi/${fallbackId}/hqdefault.jpg`;
}

function parseEntries(stdout: string, limit: number, expectPlaylists: boolean) {
  const data = JSON.parse(stdout);
  const raw = Array.isArray(data?.entries) ? data.entries : [];
  const items: {
    kind: "video" | "playlist";
    videoId: string;
    playlistId?: string;
    title: string;
    channel: string;
    duration: string;
    viewCount: number;
    itemCount?: number;
    thumb: string;
    url: string;
  }[] = [];
  const seen = new Set<string>();

  for (const e of raw) {
    if (!e || typeof e !== "object") continue;
    const entry = e as Record<string, unknown>;
    const rawId = typeof entry.id === "string" ? entry.id.trim() : "";
    const entryUrl = String(entry.url || entry.webpage_url || "");
    const isMix = rawId.startsWith("RD") || /^Mix\s*-\s*/i.test(String(entry.title || ""));
    const isPlaylist =
      expectPlaylists ||
      (!isMix && (
        entry._type === "playlist" ||
        entryUrl.includes("/playlist?list=") ||
        (rawId.length > 0 && rawId.length !== 11 && !entryUrl.includes("/channel/") && !entryUrl.includes("/@"))
      ));

    if (!rawId || seen.has(rawId)) continue;
    if (entryUrl.includes("/channel/") || entryUrl.includes("/@")) continue;
    let effectiveId = rawId;
    if (isMix && !expectPlaylists) {
      const m = entryUrl.match(/[?&]v=([A-Za-z0-9_-]{11})/);
      if (m) effectiveId = m[1];
      else if (rawId.startsWith("RD") && rawId.length === 13) effectiveId = rawId.slice(2);
      else continue;
    }
    if (!isPlaylist && effectiveId.length !== 11) continue;

    seen.add(rawId);
    const title = String(entry.title || (isPlaylist ? "YouTube Playlist" : "YouTube Video")).slice(0, 180);
    const channel = String(entry.channel || entry.uploader || (isPlaylist ? "Playlist" : "YouTube")).slice(0, 80);
    const count =
      typeof entry.playlist_count === "number"
        ? entry.playlist_count
        : typeof entry.n_entries === "number"
          ? entry.n_entries
          : undefined;

    items.push({
      kind: isPlaylist ? "playlist" : "video",
      videoId: effectiveId,
      ...(isPlaylist ? { playlistId: rawId } : {}),
      title,
      channel,
      duration: isPlaylist ? "" : fmtDuration(typeof entry.duration === "number" ? entry.duration : null),
      viewCount: typeof entry.view_count === "number" ? entry.view_count : 0,
      ...(typeof count === "number" && count > 0 ? { itemCount: count } : {}),
      thumb: pickThumb(entry, effectiveId, isPlaylist),
      url: isPlaylist
        ? `https://www.youtube.com/playlist?list=${encodeURIComponent(rawId)}`
        : `https://www.youtube.com/watch?v=${effectiveId}`,
    });
    if (items.length >= limit) break;
  }
  return items;
}

function shuffle<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function buildTarget(params: {
  feed: FeedType;
  query: string;
  searchType: "videos" | "playlists";
  sort: "relevance" | "latest";
  playlistId: string;
}): { target: string; expectPlaylists: boolean } | { error: string } {
  if (params.feed === "search") {
    const q = params.query.trim();
    if (!q) return { error: "Provide a search query." };
    const encoded = encodeURIComponent(q);
    if (params.searchType === "playlists") {
      return {
        target: `https://www.youtube.com/results?search_query=${encoded}&sp=EgIQAw%3D%3D`,
        expectPlaylists: true,
      };
    }
    const sp = params.sort === "latest" ? "&sp=CAI%3D" : "";
    return {
      target: `https://www.youtube.com/results?search_query=${encoded}${sp}`,
      expectPlaylists: false,
    };
  }
  if (params.feed === "playlist") {
    const pid = params.playlistId.trim();
    if (!/^[A-Za-z0-9_-]{2,80}$/.test(pid)) {
      return { error: "Invalid playlist ID." };
    }
    if (pid.startsWith("RD") && pid.length === 13) {
      return {
        target: `https://www.youtube.com/watch?v=${encodeURIComponent(pid.slice(2))}&list=${encodeURIComponent(pid)}`,
        expectPlaylists: false,
      };
    }
    return {
      target: `https://www.youtube.com/playlist?list=${encodeURIComponent(pid)}`,
      expectPlaylists: false,
    };
  }
  return {
    target: FEED_URLS[params.feed],
    expectPlaylists: params.feed === "playlists",
  };
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawFeed = String(body?.feed || "recommended").toLowerCase();
    const validFeeds: FeedType[] = [
      "recommended",
      "subs",
      "history",
      "watchlater",
      "liked",
      "playlists",
      "search",
      "playlist",
    ];
    const feed: FeedType = (validFeeds.includes(rawFeed as FeedType) ? rawFeed : "recommended") as FeedType;
    const query = typeof body?.query === "string" ? body.query.slice(0, 200) : "";
    const searchType: "videos" | "playlists" = body?.searchType === "playlists" ? "playlists" : "videos";
    const sort: "relevance" | "latest" = body?.sort === "latest" ? "latest" : "relevance";
    const playlistId = typeof body?.playlistId === "string" ? body.playlistId.trim() : "";

    const built = buildTarget({ feed, query, searchType, sort, playlistId });
    if ("error" in built) {
      return NextResponse.json({ ok: false, error: built.error, items: [] }, { status: 400 });
    }

    const limit = Math.max(4, Math.min(30, Number(body?.limit) || 12));
    const offset = Math.max(0, Number(body?.offset) || 0);
    const fetchCount = Math.min(80, offset + limit + 24);
    const forceRefresh = Boolean(body?.refresh);

    // 1. Try cached browser if fresh & not forcing refresh
    if (!forceRefresh && cachedBrowser && Date.now() - cachedBrowser.verifiedAt < CACHE_TTL_MS) {
      const res = await runYtDlp(cachedBrowser.name, built.target, fetchCount);
      if (res.code === 0 && res.stdout.includes('"entries"')) {
        try {
          let pool = parseEntries(res.stdout, fetchCount, built.expectPlaylists);
          if (forceRefresh) pool = shuffle(pool);
          const items = pool.slice(offset, offset + limit);
          const hasMore = pool.length > offset + limit;
          if (items.length > 0 || offset > 0) {
            cachedBrowser.verifiedAt = Date.now();
            return NextResponse.json({
              ok: true,
              browser: cachedBrowser.name,
              feed,
              refreshedAt: new Date().toISOString(),
              items,
              hasMore,
              total: pool.length,
            });
          }
        } catch {
          // fall through to re-scan browsers
        }
      }
      if (feed !== "playlist") {
        cachedBrowser = null;
      } else {
        return NextResponse.json(
          { ok: false, error: "This YouTube playlist or Mix couldn't be opened here.", items: [] },
          { status: 404 }
        );
      }
    }

    // 2. Auto-detect working browser
    let lastError = "No logged-in browser found.";
    for (const browser of BROWSER_ORDER) {
      const res = await runYtDlp(browser, built.target, fetchCount);
      if (res.code === 0 && res.stdout.includes('"entries"')) {
        try {
          let pool = parseEntries(res.stdout, fetchCount, built.expectPlaylists);
          if (forceRefresh) pool = shuffle(pool);
          const items = pool.slice(offset, offset + limit);
          const hasMore = pool.length > offset + limit;
          if (items.length > 0 || offset > 0) {
            cachedBrowser = { name: browser, verifiedAt: Date.now() };
            return NextResponse.json({
              ok: true,
              browser,
              feed,
              refreshedAt: new Date().toISOString(),
              items,
              hasMore,
              total: pool.length,
            });
          }
        } catch {
          continue;
        }
      } else {
        const line = (res.stderr || "").trim().split("\n").pop();
        if (line && !/could not find .* cookies database/i.test(line)) {
          lastError = line.slice(0, 180);
        }
      }
    }

    return NextResponse.json({ ok: false, error: lastError, items: [] }, { status: 404 });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Feed error", items: [] },
      { status: 500 }
    );
  }
}
