"""Skill registry entrypoint; executable player functions live in player.py."""

import importlib.util
from pathlib import Path

_module_path = Path(__file__).with_name("player.py")
_spec = importlib.util.spec_from_file_location("hina_local_player", _module_path)
if _spec is None or _spec.loader is None:
    raise RuntimeError("Could not load the local player module.")
_module = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_module)


def play_video(url: str, quality: str = "", start_time: float = 0.0) -> dict:
    """Open a YouTube URL in Hina's local in-chat player (optional quality and start_time in seconds)."""
    return _module.play_video(url=url, quality=quality, start_time=start_time)


def set_quality(quality: str, session_id: str = "") -> dict:
    """Set the default playback quality (best, 1080p, 720p, 480p, 360p) and optionally switch an active session."""
    return _module.set_quality(quality=quality, session_id=session_id)


def stop_player(session_id: str) -> dict:
    """Stop playback and remove one session's cached chunks and manifest."""
    return _module.stop_player(session_id=session_id)
