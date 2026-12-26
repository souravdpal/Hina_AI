"""Functions for Dione's local in-chat video player."""

import fcntl
import json
import os
import re
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from gui import player as show_player
from gui import progress
from gui import video as show_video


SKILL_DIR = Path(__file__).resolve().parent
SERVER_SCRIPT = SKILL_DIR / "server.py"
CONFIG_DIR = Path.home() / ".config" / "hina"
CONFIG_FILE = CONFIG_DIR / "player.json"
LOCK_FILE = CONFIG_DIR / "player.lock"
PROJECT_DATA_DIR = SKILL_DIR.parents[1] / "data"
PLAYER_SERVER_VERSION = 12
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


def _normalize_quality(raw_quality: str | None) -> str:
    if raw_quality is None:
        return "best"
    key = str(raw_quality).strip().lower()
    if key in QUALITY_ALIASES:
        return QUALITY_ALIASES[key]
    raise ValueError("Quality must be one of: best, 2160p (4k), 1440p, 1080p, 720p, 480p, 360p, 240p, or 144p.")


def _read_config() -> dict:
    try:
        value = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def _write_config(config: dict) -> None:
    CONFIG_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(CONFIG_DIR, 0o700)
    temporary = CONFIG_FILE.with_suffix(".tmp")
    temporary.write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")
    os.chmod(temporary, 0o600)
    temporary.replace(CONFIG_FILE)


def _validate_storage_path(raw_path: str) -> Path:
    if not isinstance(raw_path, str) or not raw_path.strip():
        raise ValueError("Set an absolute cache folder in Settings → Local video player to enable video playback.")
    path = Path(raw_path.strip()).expanduser()
    if not path.is_absolute():
        raise ValueError("The video cache location must be an absolute path.")
    path = path.resolve()
    data_root = PROJECT_DATA_DIR.resolve()
    if path == data_root or data_root in path.parents:
        raise ValueError("Choose a cache folder outside the app's data directory.")
    if path == Path(path.anchor):
        raise ValueError("Choose a folder inside your home directory or another media drive, not the filesystem root.")
    path.mkdir(parents=True, exist_ok=True)
    if not path.is_dir() or not os.access(path, os.W_OK):
        raise ValueError(f"The selected cache folder is not writable: {path}")
    return path


def _is_server_ready(port: int, secret: str) -> bool:
    try:
        request = urllib.request.Request(
            f"http://127.0.0.1:{port}/health",
            headers={"Authorization": f"Bearer {secret}"},
            method="GET",
        )
        with urllib.request.urlopen(request, timeout=0.5) as response:
            value = json.loads(response.read(1024))
        return value.get("service") == "hina-player" and value.get("version") == PLAYER_SERVER_VERSION
    except Exception:
        return False


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _ensure_server(config: dict) -> dict:
    port = config.get("port")
    secret = config.get("secret")
    if isinstance(port, int) and isinstance(secret, str) and _is_server_ready(port, secret):
        return config

    import secrets

    port = _free_port()
    secret = secrets.token_urlsafe(32)
    environment = os.environ.copy()
    environment["HINA_PLAYER_SECRET"] = secret
    environment["PYTHONUNBUFFERED"] = "1"
    subprocess.Popen(
        [sys.executable, str(SERVER_SCRIPT), "--port", str(port)],
        cwd=str(SKILL_DIR),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        env=environment,
        start_new_session=True,
        close_fds=True,
    )
    for _ in range(50):
        if _is_server_ready(port, secret):
            config["port"] = port
            config["secret"] = secret
            _write_config(config)
            return config
        time.sleep(0.1)
    raise RuntimeError("The local player service did not start. Check that localhost ports are available.")


def _post(port: int, secret: str, endpoint: str, payload: dict, timeout: float = 45) -> dict:
    request = urllib.request.Request(
        f"http://127.0.0.1:{port}{endpoint}",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Authorization": f"Bearer {secret}", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            result = json.loads(response.read(32_000))
    except urllib.error.HTTPError as error:
        try:
            detail = json.loads(error.read(4000)).get("error", "The local player could not start.")
        except Exception:
            detail = f"The local player returned HTTP {error.code}."
        raise RuntimeError(str(detail)) from error
    if not isinstance(result, dict):
        raise RuntimeError("The local player returned an invalid response.")
    return result


def play_video(url: str, quality: str = "", start_time: float = 0.0) -> dict:
    """Play a YouTube URL in-chat using the cache folder and optional quality (best=1080p max, 720p, 480p, 360p, etc.)."""
    clean_url = url.strip() if isinstance(url, str) else ""
    if len(clean_url) > 2048 or not re.fullmatch(r"https?://(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be)/[^\s]+", clean_url, re.IGNORECASE):
        return {"ok": False, "error": "Give me a valid YouTube video URL."}

    CONFIG_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(CONFIG_DIR, 0o700)
    with open(LOCK_FILE, "a", encoding="utf-8") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        config = _read_config()
        try:
            raw_quality = quality.strip() if isinstance(quality, str) and quality.strip() else (os.environ.get("HINA_PLAYER_QUALITY") or config.get("quality") or "best")
            selected_quality = _normalize_quality(raw_quality)
            selected = _validate_storage_path(os.environ.get("HINA_PLAYER_STORAGE_PATH", ""))
            resume_seconds = float(start_time) if isinstance(start_time, (int, float)) and start_time > 0 else 0.0

            progress(f"Preparing the local player ({selected_quality})")
            config = _ensure_server(config)
            result = _post(
                config["port"], config["secret"], "/play",
                {"url": clean_url, "storage_path": str(selected), "quality": selected_quality, "start_time": resume_seconds},
                timeout=12,
            )
            if not result.get("ok"):
                return result
            stream_url = str(result.get("stream_url", ""))
            hls_url = str(result.get("hls_url", ""))
            session_id = str(result.get("session_id", ""))
            if not stream_url or not re.fullmatch(r"[a-f0-9]{32}", session_id):
                raise RuntimeError("The local player did not return a valid playback session.")
            show_player(
                stream_url,
                session_id,
                str(result.get("title") or "Preparing video…"),
                f"Resolving {selected_quality} stream · temporary local cache",
                source_url=clean_url,
                quality=selected_quality,
            )
            return {
                "ok": True,
                "state": "preparing",
                "session_id": session_id,
                "quality": selected_quality,
                "title": result.get("title", "Preparing video…"),
                "duration_seconds": None,
                "stream_url": stream_url,
                "hls_url": hls_url,
                "message": f"The in-chat player is open and resolving the {selected_quality} stream.",
            }
        except Exception as error:
            return {"ok": False, "error": str(error)}
        finally:
            fcntl.flock(lock, fcntl.LOCK_UN)


def start_download(url: str, quality: str = "") -> dict:
    """Start a persistent YouTube video download in the configured cache folder's downloads subfolder."""
    clean_url = url.strip() if isinstance(url, str) else ""
    if len(clean_url) > 2048 or not re.fullmatch(r"https://(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be)/[^\s]+", clean_url, re.IGNORECASE):
        return {"ok": False, "error": "Give a valid YouTube video URL."}
    try:
        selected_quality = _normalize_quality(quality)
        selected = _validate_storage_path(os.environ.get("HINA_PLAYER_STORAGE_PATH", ""))
        CONFIG_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
        with open(LOCK_FILE, "a", encoding="utf-8") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            try:
                config = _ensure_server(_read_config())
                return _post(config["port"], config["secret"], "/downloads/start", {
                    "url": clean_url,
                    "quality": selected_quality,
                    "storage_path": str(selected),
                }, timeout=8)
            finally:
                fcntl.flock(lock, fcntl.LOCK_UN)
    except Exception as error:
        return {"ok": False, "error": str(error)}


def list_downloads() -> dict:
    """List persistent video downloads saved beside the local player cache."""
    try:
        selected = _validate_storage_path(os.environ.get("HINA_PLAYER_STORAGE_PATH", ""))
        CONFIG_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
        with open(LOCK_FILE, "a", encoding="utf-8") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            try:
                config = _ensure_server(_read_config())
                return _post(config["port"], config["secret"], "/downloads/list", {"storage_path": str(selected)}, timeout=8)
            finally:
                fcntl.flock(lock, fcntl.LOCK_UN)
    except Exception as error:
        return {"ok": False, "error": str(error)}


def remove_download(filename: str) -> dict:
    """Remove one persistent video from the separate downloads folder, leaving playback cache untouched."""
    try:
        if not isinstance(filename, str) or len(filename) > 255:
            raise ValueError("Choose a valid downloaded video filename.")
        selected = _validate_storage_path(os.environ.get("HINA_PLAYER_STORAGE_PATH", ""))
        CONFIG_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
        with open(LOCK_FILE, "a", encoding="utf-8") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            try:
                config = _ensure_server(_read_config())
                return _post(config["port"], config["secret"], "/downloads/delete", {
                    "storage_path": str(selected),
                    "filename": filename,
                }, timeout=8)
            finally:
                fcntl.flock(lock, fcntl.LOCK_UN)
    except Exception as error:
        return {"ok": False, "error": str(error)}


def search_downloads(query: str = "") -> dict:
    """Search persistent downloaded songs and videos by title or keyword."""
    try:
        selected = _validate_storage_path(os.environ.get("HINA_PLAYER_STORAGE_PATH", ""))
        CONFIG_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
        with open(LOCK_FILE, "a", encoding="utf-8") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            try:
                config = _ensure_server(_read_config())
                return _post(config["port"], config["secret"], "/downloads/search", {
                    "storage_path": str(selected),
                    "query": query.strip()[:200] if isinstance(query, str) else "",
                }, timeout=8)
            finally:
                fcntl.flock(lock, fcntl.LOCK_UN)
    except Exception as error:
        return {"ok": False, "error": str(error)}


def play_download(filename: str) -> dict:
    """Play an already-downloaded song or video offline right inside Dione's chat."""
    from urllib.parse import quote
    try:
        if not isinstance(filename, str) or not filename or len(filename) > 255 or "/" in filename or "\\" in filename or ".." in filename:
            raise ValueError("Choose a valid downloaded filename returned by search_downloads or list_downloads.")
        selected = _validate_storage_path(os.environ.get("HINA_PLAYER_STORAGE_PATH", ""))
        target = selected / "downloads" / filename
        if not target.is_file() or target.is_symlink():
            return {"ok": False, "error": "That file was not found in your Downloads folder."}
        title = re.sub(r"\s*\[[A-Za-z0-9_-]{6,}\]\s*$", "", target.stem).strip() or filename
        stream_url = f"/api/player/downloads/stream?filename={quote(filename)}"
        show_video(stream_url, title=title, description="Playing from saved Downloads (offline)")
        return {"ok": True, "state": "ready", "title": title, "filename": filename, "stream_url": stream_url}
    except Exception as error:
        return {"ok": False, "error": str(error)}


def set_quality(quality: str, session_id: str = "") -> dict:
    """Set the default playback quality (best=1080p max, 720p, 480p, 360p) and optionally switch an active session."""
    try:
        selected_quality = _normalize_quality(quality)
    except ValueError as error:
        return {"ok": False, "error": str(error)}

    CONFIG_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(CONFIG_DIR, 0o700)
    with open(LOCK_FILE, "a", encoding="utf-8") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            config = _read_config()
            config["quality"] = selected_quality
            _write_config(config)
            if session_id and re.fullmatch(r"[a-f0-9]{32}", session_id):
                port, secret = config.get("port"), config.get("secret")
                if isinstance(port, int) and isinstance(secret, str) and _is_server_ready(port, secret):
                    result = _post(port, secret, f"/quality/{session_id}", {"quality": selected_quality}, timeout=10)
                    return {"ok": True, "quality": selected_quality, "session_updated": bool(result.get("ok"))}
            return {"ok": True, "quality": selected_quality, "message": f"Default video quality set to {selected_quality}."}
        except Exception as error:
            return {"ok": False, "error": str(error)}
        finally:
            fcntl.flock(lock, fcntl.LOCK_UN)


def stop_player(session_id: str) -> dict:
    """Stop playback and remove one session's video chunks and manifest."""
    if not isinstance(session_id, str) or not re.fullmatch(r"[a-f0-9]{32}", session_id):
        return {"ok": False, "error": "Give me a valid player session id."}
    config = _read_config()
    port, secret = config.get("port"), config.get("secret")
    if not isinstance(port, int) or not isinstance(secret, str) or not _is_server_ready(port, secret):
        return {"ok": True, "stopped": False, "message": "The player session has already ended."}
    try:
        result = _post(port, secret, "/stop", {"session_id": session_id}, timeout=5)
        return result
    except Exception as error:
        return {"ok": False, "error": str(error)}
