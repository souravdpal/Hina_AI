"""Small loopback range & on-demand 15s HLS proxy (mpv-style, 1080p max default) for local video playback."""

import argparse
import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit


CHUNK_SIZE = 1 * 1024 * 1024
MAX_RESPONSE_RANGE = 8 * 1024 * 1024
PREFETCH_AHEAD = 3
HLS_SEGMENT_SECONDS = 4
DEFAULT_MAX_HEIGHT = 1080
MAX_FULL_MUX_SECONDS = 0  # 15 min cap for full-file muxing on plain /stream/
QUALITY_ALIASES = {
    "": "best",
    "auto": "best",
    "best": "best",
    "highest": "best",
    "max": "best",
    "4k": "2160p",
    "2160": "2160p",
    "2160p": "2160p",
    "1440": "1440p",
    "1440p": "1440p",
    "2k": "1440p",
    "1080": "1080p",
    "1080p": "1080p",
    "fhd": "1080p",
    "720": "720p",
    "720p": "720p",
    "hd": "720p",
    "480": "480p",
    "480p": "480p",
    "sd": "480p",
    "360": "360p",
    "360p": "360p",
    "240": "240p",
    "240p": "240p",
    "144": "144p",
    "144p": "144p",
}
FORWARDED_SOURCE_HEADERS = {
    "accept",
    "accept-language",
    "origin",
    "referer",
    "sec-fetch-dest",
    "sec-fetch-mode",
    "sec-fetch-site",
    "user-agent",
}
ACTIVE: dict[str, dict] = {}
ACTIVE_LOCK = threading.RLock()
DOWNLOAD_JOBS: dict[str, dict] = {}
DOWNLOAD_LOCK = threading.RLock()
POOL = ThreadPoolExecutor(max_workers=6, thread_name_prefix="hina-video-cache")
PREPARE_POOL = ThreadPoolExecutor(max_workers=2, thread_name_prefix="hina-video-prepare")
PROJECT_DATA = Path(__file__).resolve().parents[2] / "data"
PLAYER_ROOT_NAME = "hina-player"
PLAYER_SERVER_VERSION = 12


def _normalize_quality(raw_quality: object) -> str:
    if raw_quality is None:
        return "best"
    key = str(raw_quality).strip().lower()
    if key in QUALITY_ALIASES:
        return QUALITY_ALIASES[key]
    raise ValueError("Quality must be one of: best, 2160p (4k), 1440p, 1080p, 720p, 480p, 360p, 240p, or 144p.")


def _quality_height(quality: str) -> int:
    if quality == "best":
        return DEFAULT_MAX_HEIGHT
    return int(quality.rstrip("p"))


def _authorized(handler) -> bool:
    expected = os.environ.get("HINA_PLAYER_SECRET", "")
    provided = handler.headers.get("Authorization", "")
    return bool(expected) and provided == f"Bearer {expected}"


def _json(handler, status: int, value: dict) -> None:
    body = json.dumps(value, ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("Access-Control-Allow-Origin", "*")
    handler.send_header("Access-Control-Allow-Methods", "GET, HEAD, POST, OPTIONS")
    handler.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type, Range")
    handler.end_headers()
    if handler.command != "HEAD":
        handler.wfile.write(body)


def _text(handler, status: int, content_type: str, text: str) -> None:
    body = text.encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", content_type)
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("Access-Control-Allow-Origin", "*")
    handler.send_header("Access-Control-Allow-Methods", "GET, HEAD, POST, OPTIONS")
    handler.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type, Range")
    handler.end_headers()
    if handler.command != "HEAD":
        handler.wfile.write(body)


def _format_selector(quality: str, has_ffmpeg: bool) -> tuple[str, str]:
    height = _quality_height(quality)
    if has_ffmpeg:
        fmt = (
            f"bv*[height<={height}][protocol^=http]+ba[protocol^=http]"
            f"/best[height<={height}][acodec!=none][vcodec!=none][protocol^=http]"
            f"/bv*[height<={height}]+ba"
            f"/best[height<={height}][acodec!=none][vcodec!=none]"
            f"/best[acodec!=none][vcodec!=none][protocol^=http]"
            f"/best[acodec!=none][vcodec!=none]"
        )
    else:
        fmt = (
            f"best[height<={height}][acodec!=none][vcodec!=none][protocol^=http]"
            f"/best[acodec!=none][vcodec!=none][protocol^=http]"
            f"/best[acodec!=none][vcodec!=none]"
        )
    sort_order = f"res:{height},vcodec:h264,acodec:m4a"
    return fmt, sort_order


def _extract_available_qualities(info: dict, max_height: int = DEFAULT_MAX_HEIGHT) -> list[str]:
    heights = set()
    for fmt in info.get("formats") or []:
        if not isinstance(fmt, dict):
            continue
        height = fmt.get("height")
        vcodec = fmt.get("vcodec")
        if isinstance(height, int) and 144 <= height <= max_height and vcodec and vcodec != "none":
            heights.add(height)
    ordered = [f"{h}p" for h in sorted(heights, reverse=True)]
    return ["best", *ordered] if ordered else ["best"]


def _best_progressive_format(info: dict, max_height: int = DEFAULT_MAX_HEIGHT) -> dict | None:
    """Return the highest-resolution combined audio+video HTTP(S) format for plain /stream/ fallback."""
    candidates = []
    for f in info.get("formats") or []:
        if not isinstance(f, dict):
            continue
        url = f.get("url")
        if not isinstance(url, str) or not url.startswith("https://"):
            continue
        if str(f.get("protocol", "")).startswith("m3u8") or urlsplit(url).path.lower().endswith(".m3u8"):
            continue
        if f.get("acodec") in (None, "none") or f.get("vcodec") in (None, "none"):
            continue
        height = int(f.get("height") or 0)
        if height > max_height:
            continue
        candidates.append(f)
    if not candidates:
        return None
    candidates.sort(
        key=lambda f: (
            int(f.get("height") or 0),
            1 if str(f.get("ext", "")).lower() == "mp4" else 0,
            float(f.get("tbr") or 0),
        ),
        reverse=True,
    )
    return candidates[0]


def _extract_hls_tracks(info: dict, max_height: int = DEFAULT_MAX_HEIGHT) -> dict[str, dict]:
    """Build per-resolution track pairs (capped at max_height, default 1080p) for 15s on-demand HLS."""
    formats = [f for f in (info.get("formats") or []) if isinstance(f, dict)]
    http_formats = [
        f for f in formats
        if isinstance(f.get("url"), str)
        and f["url"].startswith("https://")
        and not str(f.get("protocol", "")).startswith("m3u8")
        and not urlsplit(f["url"]).path.lower().endswith(".m3u8")
    ]
    if not http_formats:
        return {}

    audio_candidates = [
        f for f in http_formats
        if f.get("vcodec") == "none" and f.get("acodec") not in (None, "none")
    ]
    audio_candidates.sort(
        key=lambda f: (
            1 if str(f.get("acodec", "")).startswith("mp4a") else 0,
            float(f.get("abr") or f.get("tbr") or 0),
        ),
        reverse=True,
    )
    best_audio = audio_candidates[0] if audio_candidates else None

    by_height: dict[int, dict] = {}
    for f in http_formats:
        height = f.get("height")
        vcodec = f.get("vcodec")
        if not isinstance(height, int) or not (144 <= height <= max_height) or not vcodec or vcodec == "none":
            continue
        is_progressive = f.get("acodec") not in (None, "none")
        if not is_progressive and best_audio is None:
            continue
        is_h264 = str(vcodec).startswith("avc")
        tbr = float(f.get("tbr") or f.get("vbr") or 0)
        score = (
            1 if is_h264 else 0,
            0 if is_progressive else 1,
            tbr,
        )
        prev = by_height.get(height)
        if prev is None or score > prev["_score"]:
            by_height[height] = {
                "height": height,
                "width": int(f.get("width") or round(height * 16 / 9)),
                "bandwidth": int((tbr + (float(best_audio.get("abr") or 128) if best_audio and not is_progressive else 0)) * 1000) or height * 3500,
                "video": f,
                "audio": None if is_progressive else best_audio,
                "_score": score,
            }

    tracks: dict[str, dict] = {}
    for height in sorted(by_height, reverse=True):
        item = by_height[height]
        item.pop("_score", None)
        tracks[f"{height}p"] = item
    return tracks


def _run_ytdlp(
    url: str,
    use_cookies: bool = False,
    player_client: str | None = None,
    quality: str = "best",
    progressive_only: bool = False,
) -> dict:
    binary = shutil.which("yt-dlp")
    command = [binary] if binary else [sys.executable, "-m", "yt_dlp"]
    runtime = shutil.which("deno") or shutil.which("node")
    has_ffmpeg = bool(shutil.which("ffmpeg")) and not progressive_only
    fmt, sort_order = _format_selector(quality, has_ffmpeg)

    command += [
        "--no-playlist", "--no-progress", "--dump-single-json",
        "--socket-timeout", "8", "--extractor-retries", "1", "--retries", "1",
        "--no-check-formats",
    ]
    if runtime:
        runtime_name = "deno" if Path(runtime).name == "deno" else "node"
        command += ["--js-runtimes", f"{runtime_name}:{runtime}"]
    command += ["--remote-components", "ejs:github", "--remote-components", "ejs:npm"]
    if player_client:
        command += ["--extractor-args", f"youtube:player_client={player_client}"]
    command += ["--format", fmt, "--format-sort", sort_order]

    command.append(url)
    cookie_browser = _find_browser_profile() if use_cookies else None
    if cookie_browser:
        command[-1:-1] = ["--cookies-from-browser", cookie_browser]
    try:
        result = subprocess.run(command, capture_output=True, text=True, timeout=30, check=False)
    except subprocess.TimeoutExpired as error:
        raise TimeoutError("YouTube took too long to resolve this stream. The player stayed open while it tried; you can close it and retry later.") from error

    if result.returncode != 0:
        message = (result.stderr or result.stdout).strip()[-1200:]
        message = re.sub(r"https?://\S+", "<url>", message)
        if use_cookies:
            message = f"Browser-cookie retry did not resolve the YouTube block. {message}"
        raise RuntimeError(message or "yt-dlp could not extract a playable stream.")
    try:
        info = json.loads(result.stdout)
    except json.JSONDecodeError as error:
        raise RuntimeError("yt-dlp returned invalid video information.") from error

    if info.get("is_live"):
        raise RuntimeError("This link is a live HLS stream. The local chunk-cache player currently needs a range-enabled video file.")

    requested_formats = info.get("requested_formats")
    if isinstance(requested_formats, list) and len(requested_formats) == 2:
        if not has_ffmpeg:
            raise RuntimeError("This video needs separate audio and video tracks, but ffmpeg is not installed.")
        for track in requested_formats:
            track_url = track.get("url") if isinstance(track, dict) else None
            if not isinstance(track_url, str) or not track_url.startswith("https://"):
                raise RuntimeError("yt-dlp did not return direct HTTPS URLs for the high-quality tracks.")
            if track.get("protocol", "").startswith("m3u8") or urlsplit(track_url).path.lower().endswith(".m3u8"):
                raise RuntimeError("This link is a live HLS stream. The local player needs a direct HTTPS stream.")
        info["_hina_used_browser_cookies"] = use_cookies
        return info

    direct_url = info.get("url")
    if not isinstance(direct_url, str) or not direct_url.startswith("https://"):
        raise RuntimeError("yt-dlp did not find a direct HTTPS video stream.")
    if info.get("protocol", "").startswith("m3u8") or urlsplit(direct_url).path.lower().endswith(".m3u8"):
        raise RuntimeError("This link is a live HLS stream. The local chunk-cache player currently needs a range-enabled video file.")
    info["_hina_used_browser_cookies"] = use_cookies
    return info


def _find_browser_profile() -> str | None:
    home = Path.home()
    profiles = (
        ("chrome", home / ".config" / "google-chrome"),
        ("chromium", home / ".config" / "chromium"),
        ("brave", home / ".config" / "BraveSoftware" / "Brave-Browser"),
        ("edge", home / ".config" / "microsoft-edge"),
        ("vivaldi", home / ".config" / "vivaldi"),
        ("opera", home / ".config" / "opera"),
    )
    candidates = []
    for browser, profile in profiles:
        if profile.is_dir():
            cookie_files = [profile / "Default" / "Network" / "Cookies", profile / "Default" / "Cookies"]
            cookie_files.extend(profile.glob("Profile */Network/Cookies"))
            cookie_files.extend(profile.glob("Profile */Cookies"))
            modified = max((item.stat().st_mtime for item in cookie_files if item.is_file()), default=0)
            candidates.append((modified, browser))
    return max(candidates, default=(0, None))[1]


def _needs_cookie_fallback(message: str) -> bool:
    lowered = message.lower()
    markers = (
        "not a bot", "confirm you're not", "sign in to confirm", "login required",
        "challenge solving failed", "requested format is not available", "no formats found",
        "http error 403", "http 403",
    )
    return any(marker in lowered for marker in markers)


def _is_retryable_client_error(message: str) -> bool:
    lowered = message.lower()
    if _needs_cookie_fallback(lowered):
        return True
    markers = (
        "403",
        "forbidden",
        "took too long",
        "timed out",
        "drm",
        "sabr",
        "hls stream",
        "byte-range",
        "direct https",
        "separate audio and video",
        "playable stream",
        "ffmpeg mux",
    )
    return any(marker in lowered for marker in markers)


def _source_headers(info: dict, range_header: str | None = None) -> dict[str, str]:
    source = info.get("http_headers")
    headers = {
        str(key): str(value)
        for key, value in source.items()
        if isinstance(source, dict)
        and str(key).lower() in FORWARDED_SOURCE_HEADERS
        and isinstance(value, (str, int, float))
    } if isinstance(source, dict) else {}
    headers.setdefault("User-Agent", "Mozilla/5.0")
    headers.setdefault("Referer", "https://www.youtube.com/")
    if range_header is not None:
        headers["Range"] = range_header
    return headers


def _ffmpeg_headers_arg(headers: dict[str, str]) -> str:
    return "".join(f"{key}: {value}\r\n" for key, value in headers.items() if key.lower() != "range")


def _evict_old_hls_segments(seg_dir: Path, keep_center: int, radius: int = 120) -> None:
    """Drop segments far away from the current playhead to keep disk usage tiny."""
    try:
        for item in seg_dir.glob("seg_*.ts"):
            m = re.fullmatch(r"seg_(\d{5})\.ts", item.name)
            if m and abs(int(m.group(1)) - keep_center) > radius:
                item.unlink(missing_ok=True)
    except OSError:
        pass


def _run_ffmpeg_segment(session: dict, cmd: list[str], tmp_file: Path, timeout_sec: float = 25) -> bool:
    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        deadline = time.monotonic() + timeout_sec
        while proc.poll() is None:
            if session["closed"].is_set() or time.monotonic() > deadline:
                proc.terminate()
                try:
                    proc.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    proc.kill()
                tmp_file.unlink(missing_ok=True)
                return False
            time.sleep(0.05)
        if proc.returncode == 0 and tmp_file.is_file() and tmp_file.stat().st_size > 0:
            return True
    except Exception:
        pass
    tmp_file.unlink(missing_ok=True)
    return False


def _fetch_hls_segment(session: dict, quality_key: str, seg_idx: int, is_prefetch: bool = False) -> Path | None:
    """Remux a 6s slice using instant stream-copy for H.264/AAC; fallback to ultrafast x264 only if needed."""
    if session["closed"].is_set() or seg_idx < 0:
        return None
    if is_prefetch:
        latest = session.get("latest_hls_seg")
        if isinstance(latest, int) and (seg_idx < latest or seg_idx > latest + PREFETCH_AHEAD + 1):
            return None
    tracks = session.get("hls_tracks") or {}
    track = tracks.get(quality_key)
    duration = session.get("duration") or 0
    if not track or duration <= 0:
        return None
    start_sec = seg_idx * HLS_SEGMENT_SECONDS
    if start_sec >= duration:
        return None
    seg_dur = min(HLS_SEGMENT_SECONDS, max(0.5, duration - start_sec))

    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        return None

    target = session["folder"] / "hls" / quality_key / f"seg_{seg_idx:05d}.ts"
    target.parent.mkdir(parents=True, exist_ok=True)
    lock_key = f"hls:{quality_key}:{seg_idx}"
    with session["locks_guard"]:
        lock = session["chunk_locks"].setdefault(lock_key, threading.Lock())
    with lock:
        if target.is_file() and target.stat().st_size > 0:
            return target
        if session["closed"].is_set():
            return None

        video_track = track["video"]
        audio_track = track.get("audio")
        v_codec = str(video_track.get("vcodec") or "").lower()
        a_codec = str((audio_track or video_track).get("acodec") or "").lower()
        v_headers = _ffmpeg_headers_arg(_source_headers(video_track))
        tmp_file = target.with_suffix(".tmp.ts")

        base_cmd = [
            ffmpeg_bin, "-y", "-hide_banner", "-loglevel", "error",
            "-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "2",
            "-ss", f"{start_sec:.3f}",
            "-headers", v_headers,
            "-i", video_track["url"],
        ]
        if audio_track:
            a_headers = _ffmpeg_headers_arg(_source_headers(audio_track))
            base_cmd += [
                "-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "2",
                "-ss", f"{start_sec:.3f}",
                "-headers", a_headers,
                "-i", audio_track["url"],
                "-map", "0:v:0", "-map", "1:a:0",
            ]
        else:
            base_cmd += ["-map", "0:v:0", "-map", "0:a:0?"]

        # Frame-accurate cut eliminates keyframe overlap/repeat jitter between segments
        _ = (v_codec, a_codec)
        encode_cmd = base_cmd + [
            "-t", f"{seg_dur:.3f}",
            "-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency", "-crf", "24", "-pix_fmt", "yuv420p",
            "-g", "30", "-keyint_min", "30",
            "-c:a", "aac", "-b:a", "128k",
            "-muxdelay", "0", "-muxpreload", "0",
            "-output_ts_offset", f"{start_sec:.3f}",
            "-f", "mpegts",
            str(tmp_file),
        ]
        if _run_ffmpeg_segment(session, encode_cmd, tmp_file, timeout_sec=45):
            tmp_file.replace(target)
            if not is_prefetch:
                _evict_old_hls_segments(target.parent, seg_idx)
            return target
        return None


def _schedule_hls_prefetch(session: dict, quality_key: str, seg_idx: int) -> None:
    session["latest_hls_seg"] = seg_idx
    duration = session.get("duration") or 0
    total = max(1, int((duration + HLS_SEGMENT_SECONDS - 1) // HLS_SEGMENT_SECONDS))
    for nxt in range(seg_idx + 1, min(total, seg_idx + 1 + PREFETCH_AHEAD)):
        POOL.submit(_fetch_hls_segment, session, quality_key, nxt, True)


def _mux_tracks_with_ffmpeg(session: dict, video_track: dict, audio_track: dict, output_dir: Path) -> tuple[Path, str]:
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise RuntimeError("ffmpeg is not installed.")

    v_ext = str(video_track.get("ext") or "").lower()
    a_ext = str(audio_track.get("ext") or "").lower()
    if v_ext == "webm" and a_ext == "webm":
        out_ext = "webm"
        content_type = "video/webm"
    else:
        out_ext = "mp4"
        content_type = "video/mp4"

    output_file = output_dir / f"media.{out_ext}"
    video_headers = _ffmpeg_headers_arg(_source_headers(video_track))
    audio_headers = _ffmpeg_headers_arg(_source_headers(audio_track))
    cmd = [
        ffmpeg_bin,
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-headers",
        video_headers,
        "-i",
        video_track["url"],
        "-headers",
        audio_headers,
        "-i",
        audio_track["url"],
        "-c",
        "copy",
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
    ]
    if out_ext == "mp4":
        cmd += ["-movflags", "+faststart"]
    cmd.append(str(output_file))

    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    deadline = time.monotonic() + 180
    while proc.poll() is None:
        if session["closed"].is_set():
            proc.terminate()
            try:
                proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                proc.kill()
            raise RuntimeError("Playback session was closed.")
        if time.monotonic() > deadline:
            proc.terminate()
            try:
                proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                proc.kill()
            raise TimeoutError("Timed out while preparing the high-quality stream.")
        time.sleep(0.25)

    _, stderr = proc.communicate()
    if proc.returncode != 0 or not output_file.is_file() or output_file.stat().st_size == 0:
        detail = (stderr or "").strip()[-600:]
        raise RuntimeError(f"ffmpeg mux failed ({proc.returncode}): {detail or 'unknown error'}")
    return output_file, content_type


def _probe_size(media_url: str, source_headers: dict[str, str]) -> tuple[int, str]:
    request = urllib.request.Request(media_url, headers=source_headers)
    try:
        with urllib.request.urlopen(request, timeout=6) as response:
            content_range = response.headers.get("Content-Range", "")
            match = re.fullmatch(r"bytes\s+\d+-\d+/(\d+)", content_range, re.IGNORECASE)
            content_type = response.headers.get("Content-Type", "video/mp4").split(";", 1)[0].strip()
            if response.status == 206 and match:
                return int(match.group(1)), content_type
    except urllib.error.HTTPError as error:
        if error.code == 403:
            raise RuntimeError("The video host rejected the byte-range request with HTTP 403. This source cannot be opened in the local player right now.") from error
        raise RuntimeError(f"The video host rejected the range request with HTTP {error.code}.") from error
    except (urllib.error.URLError, TimeoutError, ValueError) as error:
        raise RuntimeError(f"Could not inspect the video stream: {error}") from error
    raise RuntimeError("The video source does not support byte-range streaming, so smooth seeking and chunk caching are unavailable.")


def _write_manifest(session: dict) -> None:
    with session["manifest_lock"]:
        manifest = {
            "session_id": session["id"],
            "title": session["title"],
            "duration_seconds": session["duration"],
            "quality": session.get("quality", "best"),
            "resolution": session.get("resolution"),
            "available_qualities": session.get("available_qualities", ["best"]),
            "hls_ready": bool(session.get("hls_tracks") and session.get("duration")),
            "hls_segment_seconds": HLS_SEGMENT_SECONDS,
            "content_type": session["content_type"],
            "size_bytes": session["size"],
            "chunk_size_bytes": CHUNK_SIZE,
            "cached_chunks": sorted(session["cached_chunks"]),
        }
        target = session["folder"] / "manifest.json"
        temporary = target.with_suffix(".tmp")
        temporary.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
        temporary.replace(target)


def _chunk_path(session: dict, index: int) -> Path:
    return session["folder"] / "chunks" / f"{index:08d}.bin"


def _fetch_chunk(session: dict, index: int) -> bool:
    if session["closed"].is_set() or index < 0:
        return False
    start = index * CHUNK_SIZE
    if start >= session["size"]:
        return False
    end = min(session["size"] - 1, start + CHUNK_SIZE - 1)
    target = _chunk_path(session, index)
    target.parent.mkdir(parents=True, exist_ok=True)
    with session["locks_guard"]:
        lock = session["chunk_locks"].setdefault(index, threading.Lock())
    with lock:
        if target.is_file() and target.stat().st_size == end - start + 1:
            return True
        if session["closed"].is_set():
            return False
        request = urllib.request.Request(
            session["source_url"],
            headers=_source_headers(session, f"bytes={start}-{end}"),
        )
        try:
            with urllib.request.urlopen(request, timeout=35) as response:
                data = response.read(CHUNK_SIZE + 1)
                if response.status != 206 or len(data) != end - start + 1:
                    return False
        except Exception:
            return False
        if session["closed"].is_set():
            return False
        temporary = target.with_suffix(".tmp")
        temporary.write_bytes(data)
        if session["closed"].is_set():
            temporary.unlink(missing_ok=True)
            return False
        temporary.replace(target)
        with session["manifest_lock"]:
            session["cached_chunks"].add(index)
        _write_manifest(session)
        return True


def _schedule_prefetch(session: dict, last_index: int) -> None:
    count = (session["size"] + CHUNK_SIZE - 1) // CHUNK_SIZE
    for index in range(last_index + 1, min(count, last_index + PREFETCH_AHEAD + 1)):
        POOL.submit(_fetch_chunk, session, index)


def _cleanup_session_folder(session: dict) -> None:
    folder = session.get("folder")
    if folder:
        shutil.rmtree(folder, ignore_errors=True)
        try:
            folder.parent.rmdir()
        except OSError:
            pass


def _stop_session(session_id: str) -> bool:
    with ACTIVE_LOCK:
        session = ACTIVE.pop(session_id, None)
    if not session:
        return False
    session["closed"].set()
    _cleanup_session_folder(session)
    return True


def _prepare_session(session: dict, raw_url: str, storage: Path, port: int, retry: bool = False) -> None:
    folder = None
    try:
        if session["closed"].is_set():
            return
        quality = session.get("quality", "best")
        max_height = _quality_height(quality)
        browser_profile = _find_browser_profile()
        attempts = [(False, None, False, f"Connecting to YouTube ({quality})")]
        if browser_profile:
            attempts.append((True, "default,-tv", False, f"Retrying with your browser session ({quality})"))
        attempts.extend([
            (False, "web_embedded", False, f"Trying embedded YouTube player ({quality})"),
            (False, "android", False, f"Trying Android YouTube client ({quality})"),
            (False, "tv_simply", False, f"Trying alternate TV YouTube client ({quality})"),
            (False, "default,-tv,web_embedded", False, f"Trying fallback YouTube clients ({quality})"),
            (False, "tv", False, f"Trying TV YouTube client ({quality})"),
            (False, "web_embedded", True, "Falling back to standard progressive stream"),
        ])

        folder = storage / PLAYER_ROOT_NAME / session["id"]
        if folder.exists():
            shutil.rmtree(folder, ignore_errors=True)
        folder.mkdir(parents=True, exist_ok=False)
        (folder / "chunks").mkdir()

        last_error = None
        info = None
        source_url = ""
        source_headers = {}
        size = 0
        content_type = "video/mp4"
        local_file: Path | None = None
        resolution: str | None = None
        hls_tracks: dict[str, dict] = {}
        has_ffmpeg = bool(shutil.which("ffmpeg"))

        for use_cookies, player_client, progressive_only, stage in attempts:
            if session["closed"].is_set():
                shutil.rmtree(folder, ignore_errors=True)
                return
            with ACTIVE_LOCK:
                if ACTIVE.get(session["id"]) is not session:
                    shutil.rmtree(folder, ignore_errors=True)
                    return
                session["stage"] = stage
            try:
                info = _run_ytdlp(
                    raw_url,
                    use_cookies=use_cookies,
                    player_client=player_client,
                    quality=quality,
                    progressive_only=progressive_only,
                )
                if session["closed"].is_set():
                    shutil.rmtree(folder, ignore_errors=True)
                    return

                duration_val = info.get("duration")
                duration_num = float(duration_val) if isinstance(duration_val, (int, float)) else 0.0
                hls_tracks = _extract_hls_tracks(info, max_height=max_height) if (has_ffmpeg and duration_num > 0) else {}

                requested_formats = info.get("requested_formats")
                if isinstance(requested_formats, list) and len(requested_formats) == 2:
                    video_track, audio_track = requested_formats[0], requested_formats[1]
                    height = video_track.get("height")
                    resolution = f"{height}p" if isinstance(height, int) else quality
                    if duration_num > 0 and duration_num <= MAX_FULL_MUX_SECONDS:
                        with ACTIVE_LOCK:
                            if ACTIVE.get(session["id"]) is session:
                                session["stage"] = f"Preparing {resolution} stream"
                        local_file, content_type = _mux_tracks_with_ffmpeg(session, video_track, audio_track, folder)
                        size = local_file.stat().st_size
                    else:
                        prog = _best_progressive_format(info, max_height=max_height)
                        if prog:
                            source_url = prog["url"]
                            source_headers = _source_headers(prog, "bytes=0-0")
                            size, content_type = _probe_size(source_url, source_headers)
                            if not content_type.startswith("video/"):
                                content_type = mimetypes.guess_type("video." + str(prog.get("ext", "mp4")))[0] or "video/mp4"
                        elif hls_tracks:
                            # Stream 6s stream-copied HLS segments directly instead of downloading the whole file
                            local_file = None
                            size = 0
                        else:
                            raise RuntimeError("No playable stream format was found for this video.")
                else:
                    height = info.get("height")
                    resolution = f"{height}p" if isinstance(height, int) else quality
                    source_url = info["url"]
                    source_headers = _source_headers(info, "bytes=0-0")
                    size, content_type = _probe_size(source_url, source_headers)
                    if not content_type.startswith("video/"):
                        content_type = mimetypes.guess_type("video." + str(info.get("ext", "mp4")))[0] or "video/mp4"
                break
            except Exception as error:
                last_error = error
                if not _is_retryable_client_error(str(error)):
                    raise
        else:
            raise RuntimeError(
                f"Could not open this YouTube stream after trying multiple YouTube clients. Last error: {last_error}"
            ) from last_error

        if session["closed"].is_set():
            shutil.rmtree(folder, ignore_errors=True)
            return

        available_qualities = _extract_available_qualities(info, max_height=max_height)
        with ACTIVE_LOCK:
            if ACTIVE.get(session["id"]) is not session or session["closed"].is_set():
                shutil.rmtree(folder, ignore_errors=True)
                return
            session.update({
                "title": str(info.get("title") or "Video")[:300],
                "duration": int(info["duration"]) if isinstance(info.get("duration"), (int, float)) else None,
                "source_url": source_url,
                "http_headers": source_headers,
                "local_file": local_file,
                "hls_tracks": hls_tracks,
                "size": size,
                "content_type": content_type,
                "resolution": resolution,
                "available_qualities": available_qualities,
                "cached_chunks": set(),
                "folder": folder,
            })
        _write_manifest(session)
        with ACTIVE_LOCK:
            if ACTIVE.get(session["id"]) is not session or session["closed"].is_set():
                shutil.rmtree(folder, ignore_errors=True)
                return
            session["state"] = "ready"
            session["stage"] = f"Playing ({resolution})" if resolution else "Playing"
        if hls_tracks:
            default_q = resolution if resolution in hls_tracks else next(iter(hls_tracks))
            total_segs = max(1, int((duration_num + HLS_SEGMENT_SECONDS - 1) // HLS_SEGMENT_SECONDS))
            start_at = max(0.0, float(session.get("start_time") or 0.0))
            if start_at >= duration_num:
                start_at = 0.0
            start_idx = min(total_segs - 1, int(start_at // HLS_SEGMENT_SECONDS))
            for init_idx in range(start_idx, min(total_segs, start_idx + 3)):
                POOL.submit(_fetch_hls_segment, session, default_q, init_idx)
        if local_file is None and size > 0 and source_url:
            _schedule_prefetch(session, -1)
    except Exception as error:
        if folder:
            shutil.rmtree(folder, ignore_errors=True)
        with ACTIVE_LOCK:
            if ACTIVE.get(session["id"]) is session and not session["closed"].is_set():
                session["folder"] = None
                session["local_file"] = None
                session["hls_tracks"] = {}
                session["state"] = "error"
                session["stage"] = "Stream unavailable"
                session["error"] = str(error)[:900]
    finally:
        if retry:
            session["retry_lock"].release()


def _start_session(payload: dict, port: int) -> dict:
    raw_url = payload.get("url", "")
    raw_path = payload.get("storage_path", "")
    quality = _normalize_quality(payload.get("quality", "best"))
    raw_start = payload.get("start_time", 0)
    start_time = float(raw_start) if isinstance(raw_start, (int, float)) and raw_start > 0 else 0.0
    if not isinstance(raw_url, str) or len(raw_url) > 2048:
        raise ValueError("Give a valid YouTube video URL.")
    parts = urlsplit(raw_url)
    if parts.scheme != "https" or (parts.hostname or "").lower().removeprefix("www.") not in {"youtube.com", "youtu.be", "m.youtube.com", "music.youtube.com"} or parts.username or parts.password:
        raise ValueError("Only YouTube and youtu.be URLs are supported.")
    if not isinstance(raw_path, str) or not Path(raw_path).is_absolute():
        raise ValueError("Set an absolute cache folder in Settings → Local video player.")
    storage = Path(raw_path).resolve()
    project_data = PROJECT_DATA.resolve()
    if storage == project_data or project_data in storage.parents:
        raise ValueError("Video chunks cannot be stored in the app's data directory.")
    storage.mkdir(parents=True, exist_ok=True)
    if not os.access(storage, os.W_OK):
        raise ValueError(f"The cache folder is not writable: {storage}")

    session_id = uuid.uuid4().hex
    session = {
        "id": session_id,
        "state": "preparing",
        "stage": f"Starting the local player ({quality})",
        "title": "Preparing video…",
        "duration": None,
        "quality": quality,
        "start_time": start_time,
        "resolution": None,
        "available_qualities": ["best"],
        "local_file": None,
        "hls_tracks": {},
        "source_url": "",
        "size": 0,
        "content_type": "video/mp4",
        "folder": None,
        "error": "",
        "source_url_input": raw_url,
        "storage": storage,
        "retry_lock": threading.Lock(),
        "cached_chunks": set(),
        "chunk_locks": {},
        "locks_guard": threading.Lock(),
        "manifest_lock": threading.RLock(),
        "closed": threading.Event(),
    }
    with ACTIVE_LOCK:
        ACTIVE[session_id] = session
    PREPARE_POOL.submit(_prepare_session, session, raw_url, storage, port)
    return {
        "ok": True,
        "state": "preparing",
        "session_id": session_id,
        "quality": quality,
        "title": "Preparing video…",
        "duration": None,
        "stream_url": f"http://127.0.0.1:{port}/stream/{session_id}",
        "hls_url": f"http://127.0.0.1:{port}/hls/{session_id}/master.m3u8",
        "status_url": f"http://127.0.0.1:{port}/status/{session_id}",
        "quality_url": f"http://127.0.0.1:{port}/quality/{session_id}",
    }


def _download_folder(raw_path: object) -> Path:
    if not isinstance(raw_path, str) or not Path(raw_path).is_absolute():
        raise ValueError("Set an absolute cache folder in Settings → Local video player.")
    storage = Path(raw_path).resolve()
    project_data = PROJECT_DATA.resolve()
    if storage == project_data or project_data in storage.parents or storage == Path(storage.anchor):
        raise ValueError("Choose a writable cache folder outside the app's data directory.")
    folder = storage / "downloads"
    folder.mkdir(parents=True, exist_ok=True)
    if folder.is_symlink() or folder.resolve().parent != storage or not os.access(folder, os.W_OK):
        raise ValueError("The video downloads folder is not writable.")
    return folder


def _download_video(job_id: str, folder: Path, url: str, quality: str) -> None:
    binary = shutil.which("yt-dlp")
    command = [binary] if binary else [sys.executable, "-m", "yt_dlp"]
    runtime = shutil.which("deno") or shutil.which("node")
    has_ffmpeg = bool(shutil.which("ffmpeg"))
    fmt, sort_order = _format_selector(quality, has_ffmpeg)
    command += ["--no-playlist", "--newline", "--no-warnings", "--socket-timeout", "15", "--retries", "3"]
    if runtime:
        runtime_name = "deno" if Path(runtime).name == "deno" else "node"
        command += ["--js-runtimes", f"{runtime_name}:{runtime}"]
    command += ["--remote-components", "ejs:github", "--remote-components", "ejs:npm", "--format", fmt, "--format-sort", sort_order]
    if has_ffmpeg:
        command += ["--merge-output-format", "mp4"]
    command += ["--paths", str(folder), "--output", "%(title).180B [%(id)s].%(ext)s", url]
    use_cookies = False
    try:
        for attempt in range(2):
            active_command = list(command)
            if attempt:
                cookie_browser = _find_browser_profile()
                if cookie_browser:
                    active_command[-1:-1] = ["--cookies-from-browser", cookie_browser]
                    use_cookies = True
            result = subprocess.run(active_command, capture_output=True, text=True, timeout=6 * 60 * 60, check=False)
            if result.returncode == 0:
                with DOWNLOAD_LOCK:
                    DOWNLOAD_JOBS[job_id].update({"state": "complete", "error": ""})
                return
            if attempt == 0 and _needs_cookie_fallback(result.stderr or result.stdout):
                continue
            message = (result.stderr or result.stdout).strip()[-900:]
            message = re.sub(r"https?://\S+", "<url>", message)
            if use_cookies:
                message = f"Browser-cookie retry did not resolve the download. {message}"
            raise RuntimeError(message or "yt-dlp could not download this video.")
    except Exception as error:
        with DOWNLOAD_LOCK:
            DOWNLOAD_JOBS[job_id].update({"state": "error", "error": str(error)[:900]})


def _start_download(payload: dict) -> dict:
    url = payload.get("url", "")
    parts = urlsplit(url) if isinstance(url, str) else None
    if not isinstance(url, str) or len(url) > 2048 or not parts or parts.scheme != "https" or (parts.hostname or "").lower().removeprefix("www.") not in {"youtube.com", "youtu.be", "m.youtube.com", "music.youtube.com"} or parts.username or parts.password:
        raise ValueError("Only valid YouTube video URLs can be downloaded.")
    quality = _normalize_quality(payload.get("quality", "best"))
    folder = _download_folder(payload.get("storage_path", ""))
    job_id = uuid.uuid4().hex
    job = {"id": job_id, "title": "Preparing download…", "state": "downloading", "error": "", "_folder": str(folder)}
    with DOWNLOAD_LOCK:
        DOWNLOAD_JOBS[job_id] = job
    PREPARE_POOL.submit(_download_video, job_id, folder, url, quality)
    return {"ok": True, "job": job}


def _list_downloads(payload: dict) -> dict:
    folder = _download_folder(payload.get("storage_path", ""))
    files = []
    for item in folder.iterdir():
        try:
            if item.is_file() and not item.is_symlink() and item.suffix.lower() in {".mp4", ".mkv", ".webm", ".mov"}:
                stat = item.stat()
                files.append({"filename": item.name, "size": stat.st_size, "modified": stat.st_mtime})
        except OSError:
            continue
    files.sort(key=lambda item: item["modified"], reverse=True)
    with DOWNLOAD_LOCK:
        jobs = [{key: value for key, value in job.items() if key != "_folder"} for job in DOWNLOAD_JOBS.values() if job.get("_folder") == str(folder)]
        jobs = jobs[-10:]
    return {"ok": True, "downloads": files[:200], "jobs": jobs[-10:]}


def _clean_download_title(filename: str) -> str:
    stem = Path(filename).stem
    stem = re.sub(r"\s*\[[A-Za-z0-9_-]{6,}\]\s*$", "", stem)
    return stem.strip() or filename


def _search_downloads(payload: dict) -> dict:
    folder = _download_folder(payload.get("storage_path", ""))
    query = payload.get("query", "")
    tokens = [tok for tok in re.findall(r"[\w]+", str(query).lower()) if tok] if isinstance(query, str) else []
    items = []
    for item in folder.iterdir():
        try:
            if item.is_file() and not item.is_symlink() and item.suffix.lower() in {".mp4", ".mkv", ".webm", ".mov", ".mp3", ".m4a", ".wav", ".flac", ".ogg"}:
                title = _clean_download_title(item.name)
                haystack = f"{title} {item.name}".lower()
                if tokens and not all(tok in haystack for tok in tokens):
                    continue
                stat = item.stat()
                items.append({
                    "filename": item.name,
                    "title": title,
                    "size": stat.st_size,
                    "modified": stat.st_mtime,
                })
        except OSError:
            continue
    items.sort(key=lambda entry: entry["modified"], reverse=True)
    return {"ok": True, "matches": items[:50], "total": len(items)}


def _delete_download(payload: dict) -> dict:
    folder = _download_folder(payload.get("storage_path", ""))
    filename = payload.get("filename", "")
    if not isinstance(filename, str) or not filename or Path(filename).name != filename or "/" in filename or "\\" in filename or Path(filename).suffix.lower() not in {".mp4", ".mkv", ".webm", ".mov"}:
        raise ValueError("Choose a valid downloaded video filename.")
    target = folder / filename
    if target.is_symlink() or not target.is_file():
        raise ValueError("That video download was not found.")
    target.unlink()
    return {"ok": True, "removed": filename}


def _switch_session_quality(session_id: str, raw_quality: object, port: int) -> tuple[int, dict]:
    quality = _normalize_quality(raw_quality)
    with ACTIVE_LOCK:
        session = ACTIVE.get(session_id)
        if not session or session["closed"].is_set():
            return 404, {"ok": False, "error": "Playback session was closed."}
        if not session["retry_lock"].acquire(blocking=False):
            return 409, {"ok": False, "error": "The stream is already being prepared."}
        _cleanup_session_folder(session)
        session["folder"] = None
        session["local_file"] = None
        session["hls_tracks"] = {}
        session["source_url"] = ""
        session["size"] = 0
        session["cached_chunks"] = set()
        session["quality"] = quality
        session["resolution"] = None
        session["state"] = "preparing"
        session["stage"] = f"Switching quality to {quality}"
        session["error"] = ""
    PREPARE_POOL.submit(_prepare_session, session, session["source_url_input"], session["storage"], port, True)
    return 202, {"ok": True, "state": "preparing", "quality": quality}


class PlayerHandler(BaseHTTPRequestHandler):
    server_version = "HinaLocalPlayer/1"

    def log_message(self, _format, *_args):
        return

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, HEAD, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type, Range")
        self.send_header("Access-Control-Max-Age", "600")
        self.end_headers()

    def do_GET(self):
        if self.path == "/health":
            if not _authorized(self):
                return _json(self, 403, {"error": "Unauthorized"})
            return _json(self, 200, {"service": "hina-player", "version": PLAYER_SERVER_VERSION})
        match = re.fullmatch(r"/hls/([a-f0-9]{32})/master\.m3u8", self.path)
        if match:
            return self._hls_master(match.group(1))
        match = re.fullmatch(r"/hls/([a-f0-9]{32})/(\d+p)/index\.m3u8", self.path)
        if match:
            return self._hls_playlist(match.group(1), match.group(2))
        match = re.fullmatch(r"/hls/([a-f0-9]{32})/(\d+p)/seg_(\d{5})\.ts", self.path)
        if match:
            return self._hls_segment(match.group(1), match.group(2), int(match.group(3)))
        match = re.fullmatch(r"/stream/([a-f0-9]{32})", self.path)
        if match:
            return self._stream(match.group(1))
        match = re.fullmatch(r"/status/([a-f0-9]{32})", self.path)
        if match:
            with ACTIVE_LOCK:
                session = ACTIVE.get(match.group(1))
                status = {
                    "state": session.get("state", "preparing"),
                    "stage": session.get("stage", "Starting the local player"),
                    "title": session.get("title", "Preparing video…"),
                    "duration": session.get("duration"),
                    "quality": session.get("quality", "best"),
                    "resolution": session.get("resolution"),
                    "available_qualities": session.get("available_qualities", ["best"]),
                    "hls_url": f"http://127.0.0.1:{self.server.server_port}/hls/{match.group(1)}/master.m3u8",
                    "error": session.get("error", ""),
                } if session else None
            if status is None:
                return _json(self, 404, {"error": "Playback session was closed."})
            return _json(self, 200, {"ok": True, **status})
        match = re.fullmatch(r"/retry/([a-f0-9]{32})", self.path)
        if match:
            with ACTIVE_LOCK:
                session = ACTIVE.get(match.group(1))
                if not session:
                    return _json(self, 404, {"ok": False, "error": "Playback session was closed."})
                if session.get("state") != "error":
                    return _json(self, 409, {"ok": False, "error": "This video is not in a failed state."})
                if not session["retry_lock"].acquire(blocking=False):
                    return _json(self, 409, {"ok": False, "error": "A retry is already in progress."})
                session["state"] = "preparing"
                session["stage"] = "Retrying the stream"
                session["error"] = ""
            PREPARE_POOL.submit(_prepare_session, session, session["source_url_input"], session["storage"], self.server.server_port, True)
            return _json(self, 202, {"ok": True, "state": "preparing"})
        match = re.fullmatch(r"/manifest/([a-f0-9]{32})", self.path)
        if match:
            with ACTIVE_LOCK:
                session = ACTIVE.get(match.group(1))
            if not session or session.get("state") != "ready" or not session.get("folder"):
                return _json(self, 404, {"error": "Playback cache was closed."})
            manifest = session["folder"] / "manifest.json"
            try:
                body = manifest.read_bytes()
            except OSError:
                return _json(self, 404, {"error": "Playback manifest is unavailable."})
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return
        match = re.fullmatch(r"/stop/([a-f0-9]{32})", self.path)
        if match:
            stopped = _stop_session(match.group(1))
            return _json(self, 200, {"ok": True, "stopped": stopped})
        return _json(self, 404, {"error": "Not found"})

    def _hls_master(self, session_id: str):
        with ACTIVE_LOCK:
            session = ACTIVE.get(session_id)
        if not session or session["closed"].is_set():
            return _json(self, 410, {"error": "Playback cache has been closed."})
        if session.get("state") != "ready":
            if session.get("state") == "preparing":
                self.send_response(425)
                self.send_header("Retry-After", "1")
                self.send_header("Access-Control-Allow-Origin", "*")
                self.end_headers()
                return
            return _json(self, 503, {"error": session.get("error") or "Stream unavailable."})
        tracks = session.get("hls_tracks") or {}
        if not tracks:
            return _json(self, 404, {"error": "HLS tracks are unavailable for this stream."})

        lines = ["#EXTM3U", "#EXT-X-VERSION:3"]
        for q_key, track in tracks.items():
            lines.append(
                f'#EXT-X-STREAM-INF:BANDWIDTH={track["bandwidth"]},RESOLUTION={track["width"]}x{track["height"]},NAME="{q_key}"'
            )
            lines.append(f"/hls/{session_id}/{q_key}/index.m3u8")
        return _text(self, 200, "application/vnd.apple.mpegurl", "\n".join(lines) + "\n")

    def _hls_playlist(self, session_id: str, quality_key: str):
        with ACTIVE_LOCK:
            session = ACTIVE.get(session_id)
        if not session or session["closed"].is_set():
            return _json(self, 410, {"error": "Playback cache has been closed."})
        tracks = session.get("hls_tracks") or {}
        duration = session.get("duration") or 0
        if quality_key not in tracks or duration <= 0:
            return _json(self, 404, {"error": "Quality playlist not found."})

        lines = [
            "#EXTM3U",
            "#EXT-X-VERSION:3",
            f"#EXT-X-TARGETDURATION:{HLS_SEGMENT_SECONDS}",
            "#EXT-X-MEDIA-SEQUENCE:0",
            "#EXT-X-PLAYLIST-TYPE:VOD",
        ]
        total = max(1, int((duration + HLS_SEGMENT_SECONDS - 1) // HLS_SEGMENT_SECONDS))
        for idx in range(total):
            seg_dur = min(HLS_SEGMENT_SECONDS, max(0.5, duration - idx * HLS_SEGMENT_SECONDS))
            lines.append(f"#EXTINF:{seg_dur:.3f},")
            lines.append(f"/hls/{session_id}/{quality_key}/seg_{idx:05d}.ts")
        lines.append("#EXT-X-ENDLIST")
        return _text(self, 200, "application/vnd.apple.mpegurl", "\n".join(lines) + "\n")

    def _hls_segment(self, session_id: str, quality_key: str, seg_idx: int):
        with ACTIVE_LOCK:
            session = ACTIVE.get(session_id)
        if not session or session["closed"].is_set():
            return _json(self, 410, {"error": "Playback cache has been closed."})
        seg_file = _fetch_hls_segment(session, quality_key, seg_idx)
        if not seg_file:
            return _json(self, 502, {"error": "Could not fetch video segment."})
        _schedule_hls_prefetch(session, quality_key, seg_idx)
        data = seg_file.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", "video/mp2t")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def do_HEAD(self):
        match = re.fullmatch(r"/stream/([a-f0-9]{32})", self.path)
        if not match:
            return self.send_error(404)
        with ACTIVE_LOCK:
            session = ACTIVE.get(match.group(1))
        if not session:
            return self.send_error(410)
        if session.get("state") != "ready":
            self.send_response(425 if session.get("state") == "preparing" else 503)
            self.send_header("Retry-After", "1")
            self.end_headers()
            return
        self.send_response(200)
        self.send_header("Content-Type", session["content_type"])
        self.send_header("Content-Length", str(session["size"]))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()

    def do_POST(self):
        if not _authorized(self):
            return _json(self, 403, {"error": "Unauthorized"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 12_000:
                raise ValueError("Invalid player request size.")
            payload = json.loads(self.rfile.read(length))
            if not isinstance(payload, dict):
                raise ValueError("Player request must be a JSON object.")
            if self.path == "/play":
                return _json(self, 200, _start_session(payload, self.server.server_port))
            if self.path == "/downloads/start":
                return _json(self, 202, _start_download(payload))
            if self.path == "/downloads/list":
                return _json(self, 200, _list_downloads(payload))
            if self.path == "/downloads/search":
                return _json(self, 200, _search_downloads(payload))
            if self.path == "/downloads/delete":
                return _json(self, 200, _delete_download(payload))
            match = re.fullmatch(r"/quality/([a-f0-9]{32})", self.path)
            if match:
                status_code, body = _switch_session_quality(match.group(1), payload.get("quality", "best"), self.server.server_port)
                return _json(self, status_code, body)
            if self.path == "/quality":
                session_id = payload.get("session_id", "")
                if not isinstance(session_id, str) or not re.fullmatch(r"[a-f0-9]{32}", session_id):
                    raise ValueError("Invalid player session id.")
                status_code, body = _switch_session_quality(session_id, payload.get("quality", "best"), self.server.server_port)
                return _json(self, status_code, body)
            if self.path == "/stop":
                session_id = payload.get("session_id", "")
                if not isinstance(session_id, str) or not re.fullmatch(r"[a-f0-9]{32}", session_id):
                    raise ValueError("Invalid player session id.")
                return _json(self, 200, {"ok": True, "stopped": _stop_session(session_id)})
            return _json(self, 404, {"error": "Not found"})
        except Exception as error:
            return _json(self, 400, {"ok": False, "error": str(error)[:1500]})

    def _stream(self, session_id: str):
        with ACTIVE_LOCK:
            session = ACTIVE.get(session_id)
        if not session or session["closed"].is_set():
            return _json(self, 410, {"error": "Playback cache has been closed."})
        if session.get("state") != "ready":
            state = session.get("state")
            if state == "preparing":
                self.send_response(425)
                self.send_header("Retry-After", "1")
                self.send_header("Access-Control-Allow-Origin", "*")
                self.end_headers()
                return
            return _json(self, 503, {"error": session.get("error") or "The video stream could not be prepared."})

        local_file = session.get("local_file")
        if session.get("size", 0) <= 0 and not (isinstance(local_file, Path) and local_file.is_file()):
            return _json(self, 404, {"error": "No stream available."})

        header = self.headers.get("Range", "")
        start, end, partial = 0, session["size"] - 1, not bool(header)
        if header:
            match = re.fullmatch(r"bytes=(\d*)-(\d*)", header.strip())
            if not match or not (match.group(1) or match.group(2)):
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{session['size']}")
                self.end_headers()
                return
            partial = True
            if match.group(1):
                start = int(match.group(1))
                end = int(match.group(2)) if match.group(2) else session["size"] - 1
            else:
                suffix = int(match.group(2))
                start = max(0, session["size"] - suffix)
                end = session["size"] - 1
        if start >= session["size"] or end < start:
            self.send_response(416)
            self.send_header("Content-Range", f"bytes */{session['size']}")
            self.end_headers()
            return
        end = min(end, session["size"] - 1)
        if header:
            end = min(end, start + MAX_RESPONSE_RANGE - 1)

        if isinstance(local_file, Path) and local_file.is_file():
            self.send_response(206 if partial else 200)
            self.send_header("Content-Type", session["content_type"])
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(end - start + 1))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Cache-Control", "no-store")
            if partial:
                self.send_header("Content-Range", f"bytes {start}-{end}/{session['size']}")
            self.end_headers()
            remaining = end - start + 1
            try:
                with local_file.open("rb") as stream:
                    stream.seek(start)
                    while remaining > 0 and not session["closed"].is_set():
                        data = stream.read(min(remaining, CHUNK_SIZE))
                        if not data:
                            break
                        self.wfile.write(data)
                        self.wfile.flush()
                        remaining -= len(data)
            except (BrokenPipeError, ConnectionResetError, OSError):
                return
            return

        # Direct byte-range passthrough (no disk write stall, instant seeking)
        upstream_req = urllib.request.Request(
            session["source_url"],
            headers=_source_headers(session, f"bytes={start}-{end}"),
        )
        try:
            with urllib.request.urlopen(upstream_req, timeout=20) as upstream:
                if upstream.status not in (200, 206):
                    return _json(self, 502, {"error": f"Video host returned HTTP {upstream.status}."})
                self.send_response(206 if partial else 200)
                self.send_header("Content-Type", session["content_type"])
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Length", str(end - start + 1))
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Cache-Control", "no-store")
                if partial:
                    self.send_header("Content-Range", f"bytes {start}-{end}/{session['size']}")
                self.end_headers()
                remaining = end - start + 1
                while remaining > 0 and not session["closed"].is_set():
                    data = upstream.read(min(65536, remaining))
                    if not data:
                        break
                    self.wfile.write(data)
                    self.wfile.flush()
                    remaining -= len(data)
        except (BrokenPipeError, ConnectionResetError, OSError):
            return
        except Exception:
            return _json(self, 502, {"error": "The video source interrupted this stream. Reopen to refresh."})


class PlayerServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, required=True)
    args = parser.parse_args()
    server = PlayerServer(("127.0.0.1", args.port), PlayerHandler)
    try:
        server.serve_forever(poll_interval=0.5)
    finally:
        with ACTIVE_LOCK:
            sessions = list(ACTIVE)
        for session_id in sessions:
            _stop_session(session_id)
        server.server_close()
        POOL.shutdown(wait=False, cancel_futures=True)
        PREPARE_POOL.shutdown(wait=False, cancel_futures=True)


if __name__ == "__main__":
    main()
