import { NextResponse } from "next/server";
import { spawn } from "node:child_process";
import path from "node:path";


function isSafeYouTubeUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    const h = u.hostname.toLowerCase();
    return (
      h === "youtube.com" ||
      h === "www.youtube.com" ||
      h === "m.youtube.com" ||
      h === "youtu.be" ||
      h === "music.youtube.com"
    );
  } catch {
    return false;
  }
}

const PY_SCRIPT = `
import json, sys, yt_dlp

url = sys.argv[1]
sort = sys.argv[2] if len(sys.argv) > 2 else "top"
limit = max(0, min(60, int(sys.argv[3]) if len(sys.argv) > 3 else 25))

opts = {
    "quiet": True,
    "no_warnings": True,
    "no_color": True,
    "skip_download": True,
    "getcomments": limit > 0,
    "extractor_args": {
        "youtube": {
            "comment_sort": ["new" if sort == "new" else "top"],
            "max_comments": [str(limit), str(limit), "0", "0"],
        }
    },
}

with yt_dlp.YoutubeDL(opts) as ydl:
    info = ydl.extract_info(url, download=False)

comments_raw = (info.get("comments") or []) if limit > 0 else []
comments = []
for c in comments_raw[:limit]:
    if not isinstance(c, dict):
        continue
    comments.append({
        "id": str(c.get("id") or ""),
        "author": str(c.get("author") or "Anonymous")[:80],
        "authorThumb": str(c.get("author_thumbnail") or ""),
        "text": str(c.get("text") or "").strip(),
        "likeCount": int(c.get("like_count") or 0),
        "timeText": str(c.get("_time_text") or "").strip(),
        "isPinned": bool(c.get("is_pinned")),
        "isUploader": bool(c.get("author_is_uploader")),
    })

ud = str(info.get("upload_date") or "")
if len(ud) == 8 and ud.isdigit():
    ud = f"{ud[:4]}-{ud[4:6]}-{ud[6:]}"

print(json.dumps({
    "ok": True,
    "title": str(info.get("title") or ""),
    "channel": str(info.get("channel") or info.get("uploader") or ""),
    "uploadDate": ud,
    "viewCount": int(info.get("view_count") or 0),
    "likeCount": int(info.get("like_count") or 0),
    "commentCount": int(info.get("comment_count") or len(comments)),
    "description": str(info.get("description") or "")[:4000],
    "comments": comments,
}))
`;

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const url = typeof body?.url === "string" ? body.url.trim() : "";
    const sort = body?.sort === "new" ? "new" : "top";
    const limit = body?.metaOnly ? 0 : typeof body?.limit === "number" ? body.limit : 25;

    if (!isSafeYouTubeUrl(url)) {
      return NextResponse.json(
        { ok: false, error: "Valid YouTube URL required." },
        { status: 400 }
      );
    }

    const pythonBin = path.join(process.cwd(), ".venv", "bin", "python");
    const result = await new Promise<{ code: number; stdout: string; stderr: string }>(
      (resolve) => {
        const proc = spawn(pythonBin, ["-c", PY_SCRIPT, url, sort, String(limit)], {
          shell: false,
        });
        let stdout = "";
        let stderr = "";
        const timer = setTimeout(() => proc.kill("SIGTERM"), 25000);
        proc.stdout.on("data", (d) => (stdout += d.toString()));
        proc.stderr.on("data", (d) => (stderr += d.toString()));
        proc.on("close", (code) => {
          clearTimeout(timer);
          resolve({ code: code ?? 1, stdout, stderr });
        });
      }
    );

    if (result.code !== 0 || !result.stdout.trim()) {
      return NextResponse.json(
        { ok: false, error: result.stderr.trim().slice(0, 300) || "Failed to load comments." },
        { status: 500 }
      );
    }

    const lastLine = result.stdout.trim().split("\n").pop() || "{}";
    return NextResponse.json(JSON.parse(lastLine));
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Unknown error" },
      { status: 500 }
    );
  }
}
