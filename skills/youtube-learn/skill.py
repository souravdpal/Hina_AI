"""Transcript extraction and tutorial learning for Dione."""

import importlib.util
import os
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from gui import link, progress, output_dir


def _transcript_dir() -> Path:
    session = os.environ.get("HINA_SESSION_DIR", "").strip()
    folder = Path(session).resolve() / "logs" if session else Path(output_dir()).resolve() / "sessions" / "transcripts"
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    return folder


def _video_id(value: str) -> str:
    raw = value.strip()
    if re.fullmatch(r"[A-Za-z0-9_-]{11}", raw):
        return raw
    parsed = urlparse(raw)
    if parsed.hostname in {"youtu.be", "www.youtu.be"}:
        candidate = parsed.path.strip("/").split("/")[0]
    elif parsed.hostname and parsed.hostname.endswith("youtube.com"):
        candidate = parse_qs(parsed.query).get("v", [""])[0]
        if not candidate:
            pieces = parsed.path.strip("/").split("/")
            candidate = pieces[1] if len(pieces) > 1 and pieces[0] in {"embed", "shorts", "live"} else ""
    else:
        candidate = ""
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", candidate):
        raise ValueError("Pass a YouTube video URL or 11-character video id.")
    return candidate


def _clean_text(raw: str) -> str:
    text = re.sub(r"<[^>]+>", " ", raw)
    text = text.replace("&amp;", "&").replace("&quot;", '"').replace("&#39;", "'")
    return re.sub(r"\s+", " ", text).strip()


def _fetch_with_transcript_api(video_id: str, lang: str) -> list[dict]:
    from youtube_transcript_api import YouTubeTranscriptApi

    api = YouTubeTranscriptApi()
    fetched = api.fetch(video_id, languages=[lang])
    snippets = getattr(fetched, "snippets", fetched)
    rows = []
    for item in snippets:
        text = _clean_text(str(getattr(item, "text", "")))
        start = float(getattr(item, "start", 0) or 0)
        if text:
            rows.append({"start": start, "text": text})
    return rows


def _fetch_with_ytdlp(video_id: str, lang: str) -> list[dict]:
    logs = _transcript_dir()
    prefix = logs / f"transcript_{video_id}"
    command = [sys.executable, "-m", "yt_dlp", "--skip-download", "--write-auto-subs", "--write-subs", "--sub-langs", lang, "--sub-format", "vtt", "-o", str(prefix) + ".%(ext)s", f"https://www.youtube.com/watch?v={video_id}"]
    subprocess.run(command, capture_output=True, text=True, timeout=90, check=True)
    caption = next(iter(sorted(logs.glob(f"transcript_{video_id}*.vtt"))), None)
    if not caption:
        raise RuntimeError("yt-dlp completed without producing a caption file.")
    rows = []
    for line in caption.read_text(encoding="utf-8", errors="replace").splitlines():
        line = line.strip()
        if not line or line.startswith(("WEBVTT", "NOTE", "Kind:", "Language:")) or "-->" in line or re.fullmatch(r"\d+", line):
            continue
        text = _clean_text(line)
        if text:
            rows.append({"start": float(len(rows) * 3), "text": text})
    return rows


def get_transcript(url_or_video_id: str, lang: str = "en") -> dict:
    """Fetch a YouTube transcript, save it to logs, and return compact time-based sections."""
    video_id = _video_id(url_or_video_id)
    language = re.sub(r"[^A-Za-z0-9_-]", "", lang.strip())[:20] or "en"
    progress(f"Fetching transcript for YouTube video {video_id}…")
    try:
        rows = _fetch_with_transcript_api(video_id, language)
        source = "youtube-transcript-api"
    except Exception as first_error:
        try:
            rows = _fetch_with_ytdlp(video_id, language)
            source = "yt-dlp captions"
        except Exception as fallback_error:
            return {"ok": False, "video_id": video_id, "error": f"Transcript unavailable ({type(first_error).__name__}; fallback {type(fallback_error).__name__})."}
    if not rows:
        return {"ok": False, "video_id": video_id, "error": "The video returned no caption text."}
    logs = _transcript_dir()
    full_path = logs / f"transcript_{video_id}.txt"
    full_path.write_text("\n".join(f"[{int(row['start'] // 60):02d}:{int(row['start'] % 60):02d}] {row['text']}" for row in rows), encoding="utf-8")
    sections = []
    bucket = []
    bucket_start = 0
    for row in rows:
        minute = int(row["start"] // 60)
        if bucket and minute - bucket_start >= 4:
            sections.append({"start_minute": bucket_start, "text": " ".join(bucket)[:900]})
            bucket = []
        if not bucket:
            bucket_start = minute
        bucket.append(row["text"])
    if bucket:
        sections.append({"start_minute": bucket_start, "text": " ".join(bucket)[:900]})
    return {"ok": True, "video_id": video_id, "url": f"https://www.youtube.com/watch?v={video_id}", "source": source, "language": language, "snippet_count": len(rows), "summary": f"Transcript contains {len(rows)} caption segments in {len(sections)} time-based sections. Full text saved to logs/transcript_{video_id}.txt.", "key_sections": sections[:12], "log_path": f"logs/transcript_{video_id}.txt"}


def search_and_learn(topic: str, max_videos: int = 3) -> dict:
    """Search YouTube tutorials, fetch transcripts, and return linked takeaways."""
    query = topic.strip() if isinstance(topic, str) else ""
    if not query:
        return {"ok": False, "error": "Provide a topic to learn."}
    limit = max(1, min(3, int(max_videos)))
    module_path = Path(__file__).resolve().parents[1] / "music-videos" / "skill.py"
    spec = importlib.util.spec_from_file_location("hina_music_videos", module_path)
    if spec is None or spec.loader is None:
        return {"ok": False, "error": "The existing YouTube search skill is unavailable."}
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    try:
        import yt_dlp
        with yt_dlp.YoutubeDL({"quiet": True, "no_warnings": True, "no_color": True, "skip_download": True, "extract_flat": True}) as ydl:
            result = ydl.extract_info(f"ytsearch{limit}:{query}", download=False)
    except Exception as error:
        return {"ok": False, "error": f"YouTube search failed: {type(error).__name__}: {error}"}
    entries = result.get("entries", []) if isinstance(result, dict) else []
    videos = []
    for entry in entries[:limit] if isinstance(entries, list) else []:
        if not isinstance(entry, dict) or not isinstance(entry.get("id"), str):
            continue
        video_id = entry["id"]
        title = str(entry.get("title") or "YouTube video")[:200]
        channel = str(entry.get("channel") or entry.get("uploader") or "YouTube")[:120]
        url = f"https://www.youtube.com/watch?v={video_id}"
        link(url, label=title, description=channel)
        transcript = get_transcript(video_id)
        videos.append({"video_id": video_id, "title": title, "channel": channel, "url": url, "transcript": transcript})
    takeaways = []
    for video in videos:
        transcript = video["transcript"]
        if transcript.get("ok"):
            takeaways.append({"video": video["title"], "url": video["url"], "sections": transcript["key_sections"][:5]})
        else:
            takeaways.append({"video": video["title"], "url": video["url"], "note": transcript.get("error", "Transcript unavailable")})
    return {"ok": True, "topic": query, "videos": [{key: value for key, value in video.items() if key != "transcript"} for video in videos], "takeaways": takeaways}
