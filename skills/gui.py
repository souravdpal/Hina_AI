"""Stream user-visible progress and artifacts from a Python skill to Dione's UI.

Import these helpers from any skills/<id>/skill.py module. Run documented
functions through the chat skill bridge or the in-app /skills playground.
Calling a skill.py file directly only writes the private event protocol to
stdout; there is no browser listener to render those events. Normal function
return values go back to the model only when a model initiated the skill call.
"""

import json
import os
import re
import sys
import uuid
from pathlib import Path
from urllib.parse import urlencode, urlsplit


_PREFIX = "\x1eHINA_GUI_EVENT "
_KINDS = {"image", "video", "link", "download", "file"}


def _text(value: str, name: str, limit: int = 500) -> str:
    if not isinstance(value, str):
        raise TypeError(f"{name} must be text.")
    cleaned = value.strip()
    if len(cleaned) > limit:
        raise ValueError(f"{name} must be {limit} characters or fewer.")
    return cleaned


def _url(value: str) -> str:
    raw = _text(value, "url", 4096)
    if raw.startswith("/") and not raw.startswith("//"):
        return raw
    parsed = urlsplit(raw)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("url must be a public HTTP(S) URL or a same-origin absolute path.")
    return raw


def _send(payload: dict) -> None:
    target = getattr(sys, "__stdout__", None)
    if target is None:
        raise RuntimeError("GUI events are only available inside the Dione skill bridge.")
    target.write(_PREFIX + json.dumps(payload, ensure_ascii=False, allow_nan=False) + "\n")
    target.flush()


def progress(message: str) -> None:
    """Show a short progress update in Dione's live activity panel."""
    text = _text(message, "message")
    if not text:
        raise ValueError("message cannot be empty.")
    _send({"kind": "progress", "message": text})


def text(message: str) -> None:
    """Stream a short user-visible note while the skill is running."""
    progress(message)


def artifact(
    kind: str,
    url: str,
    label: str = "",
    description: str = "",
    filename: str = "",
    mime_type: str = "",
) -> None:
    """Show an image, video, link, or downloadable file in the chat response."""
    if kind not in _KINDS:
        raise ValueError(f"kind must be one of {sorted(_KINDS)}.")
    item = {
        "kind": kind,
        "url": _url(url),
        "label": _text(label, "label") if label else "",
        "description": _text(description, "description", 1000) if description else "",
        "filename": _text(filename, "filename", 255) if filename else "",
        "mimeType": _text(mime_type, "mime_type", 120) if mime_type else "",
    }
    _send({"kind": "artifact", "artifact": item})


def image(url: str, alt: str = "", label: str = "") -> None:
    """Stream an image preview (clicking it opens the in-app full-size viewer)."""
    artifact("image", url, label=label or alt, description=alt)


def video(url: str, title: str = "", description: str = "") -> None:
    """Show a playable YouTube or direct video artifact."""
    artifact("video", url, label=title, description=description)


def terminal_card(command: str, exit_code: int, duration_ms: float, stdout_preview: str, stderr_preview: str = "", truncated: bool = False, total_lines: int = 0, log_path: str = "", changed_files: list[str] | None = None) -> None:
    """Show a structured terminal result card with a compact output preview."""
    _send({"kind": "artifact", "artifact": {
        "kind": "terminal", "command": _text(command, "command", 4000), "exitCode": int(exit_code),
        "durationMs": max(0, round(float(duration_ms))), "stdoutPreview": _text(stdout_preview, "stdout_preview", 12000),
        "stderrPreview": _text(stderr_preview, "stderr_preview", 6000), "truncated": bool(truncated),
        "totalLines": max(0, int(total_lines)), "logPath": _text(log_path, "log_path", 255) if log_path else "",
        "changedFiles": [_text(item, "changed_file", 500) for item in (changed_files or [])[:100]],
    }})


def file_tree(files: list[str], title: str = "Workspace files") -> None:
    """Show a bounded file tree card."""
    safe_files = [_text(item, "file", 500) for item in files[:500]]
    _send({"kind": "artifact", "artifact": {"kind": "file_tree", "label": _text(title, "title", 200), "files": safe_files}})


def diff_card(path: str, diff: str, state: str = "modified") -> None:
    """Show a bounded unified diff card in the chat response."""
    if state not in {"modified", "added", "deleted", "original", "exported"}:
        state = "modified"
    _send({"kind": "artifact", "artifact": {"kind": "diff", "path": _text(path, "path", 1000), "diff": _text(diff, "diff", 100_000), "state": state}})


def player(
    url: str,
    session_id: str,
    title: str = "",
    description: str = "",
    source_url: str = "",
    quality: str = "",
) -> None:
    """Open a local cached stream in Dione's custom in-chat player."""
    stream_url = _url(url)
    identifier = _text(session_id, "session_id", 32).lower()
    if not re.fullmatch(r"[a-f0-9]{32}", identifier):
        raise ValueError("session_id must be a 32-character local player id.")
    item = {
        "kind": "player",
        "url": stream_url,
        "sessionId": identifier,
        "label": _text(title, "title") if title else "Video",
        "description": _text(description, "description", 1000) if description else "",
    }
    if source_url:
        item["sourceUrl"] = _url(source_url)
    if quality:
        item["quality"] = _text(quality, "quality", 24)
    _send({"kind": "artifact", "artifact": item})


def link(url: str, label: str = "", description: str = "") -> None:
    """Show a source or destination as a link card."""
    artifact("link", url, label=label, description=description)


def output_dir() -> Path:
    """Return and create this skill run's default output folder."""
    configured = os.environ.get("HINA_OUTPUT_DIR", "").strip()
    if not configured:
        raise RuntimeError("The private output folder is available inside an authenticated Dione skill run.")
    folder = Path(configured).expanduser()
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def download(filename: str, title: str = "", description: str = "") -> None:
    """Show a file from the skill's output folder as a downloadable chat card.

    Pass the file's name, not a URL or local path. The helper searches the
    output folder by exact filename and uses ``title`` as the card title.
    Skills run with HINA_OUTPUT_DIR set to a private per-user output folder.
    """
    wanted = _text(filename, "filename", 255)
    if wanted in {".", ".."} or Path(wanted).name != wanted or "/" in wanted or "\\" in wanted or any(ord(char) < 32 for char in wanted):
        raise ValueError("filename must be a single file name, not a path.")

    folder = output_dir()
    root = folder.resolve()
    matches = []
    for candidate in folder.rglob("*"):
        try:
            if candidate.name != wanted or candidate.is_symlink() or not candidate.is_file():
                continue
            resolved = candidate.resolve()
            if resolved != root and resolved.is_relative_to(root):
                matches.append(candidate)
        except OSError:
            continue
    if not matches:
        raise FileNotFoundError(f"{wanted!r} was not found in the skill output folder: {folder}")

    selected = max(matches, key=lambda item: item.stat().st_mtime_ns)
    relative_path = selected.relative_to(folder).as_posix()
    skill_id = _text(os.environ.get("HINA_SKILL_ID", ""), "skill id", 64)
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", skill_id):
        raise RuntimeError("download() must run inside the Dione skill bridge.")
    url = "/api/skill-output?" + urlencode({"skill_id": skill_id, "path": relative_path})
    artifact("download", url, label=title or wanted, description=description, filename=wanted)


def site(url: str, title: str = "", description: str = "", height: int = 560) -> None:
    """Show a compact, clickable website card in Dione's chat."""
    site_url = _url(url)
    if not isinstance(height, int) or isinstance(height, bool):
        raise TypeError("height must be an integer.")
    _send({
        "kind": "artifact",
        "artifact": {
            "kind": "site",
            "url": site_url,
            "label": _text(title, "title") if title else site_url,
            "description": _text(description, "description", 1000) if description else "",
            "height": max(320, min(760, height)),
        },
    })


def html(document: str, title: str = "HTML preview", height: int = 420) -> None:
    """Load a complete HTML document in a sandboxed, interactive in-chat preview card.

    Inline JavaScript and CSS work inside the opaque-origin sandbox (`allow-scripts`),
    enabling interactive charts, buttons, tabs, sliders, and scrollers while
    blocking network requests, forms, and parent/cookie access. Max size is 50 KB.
    """
    if not isinstance(document, str) or not document.strip():
        raise ValueError("document must be non-empty HTML text.")
    if len(document) > 50_000:
        raise ValueError("HTML document must be 50,000 characters or fewer.")
    if not isinstance(height, int) or isinstance(height, bool):
        raise TypeError("height must be an integer.")
    _send({
        "kind": "artifact",
        "artifact": {
            "kind": "html",
            "content": document,
            "label": _text(title, "title"),
            "height": max(160, min(760, height)),
        },
    })


def jsx(tree: dict, title: str = "Dione needs your input") -> dict:
    """Render a safe interactive JSX-style component tree and wait for its response.

    The tree is JSON data, not executable JavaScript. Allowed node types and
    properties are documented in skills/README.md. Button clicks and named
    form fields are returned to this function as a JSON object.
    """
    if not isinstance(tree, dict):
        raise TypeError("tree must be a JSX-style element object.")
    try:
        encoded_tree = json.dumps(tree, ensure_ascii=False, allow_nan=False)
    except (TypeError, ValueError) as error:
        raise ValueError("tree must contain JSON-compatible values only.") from error
    if len(encoded_tree) > 50_000:
        raise ValueError("JSX tree must be 50,000 characters or fewer.")

    request_id = uuid.uuid4().hex
    _send({
        "kind": "artifact",
        "artifact": {
            "kind": "jsx",
            "tree": tree,
            "label": _text(title, "title"),
            "requestId": request_id,
        },
    })
    source = getattr(sys, "__stdin__", None)
    if source is None:
        raise RuntimeError("Interactive JSX requires Dione's skill bridge.")
    line = source.readline()
    if not line:
        raise RuntimeError("The interactive response channel closed before a response arrived.")
    try:
        response = json.loads(line)
    except json.JSONDecodeError as error:
        raise RuntimeError("The interactive response was not valid JSON.") from error
    if not isinstance(response, dict) or response.get("requestId") != request_id:
        raise RuntimeError("The interactive response did not match this JSX request.")
    if response.get("error"):
        raise RuntimeError(str(response["error"]))
    return response.get("value") if isinstance(response.get("value"), dict) else {"value": response.get("value")}


def chess_board(game_id: str, fen: str, mood: str = "relaxed", skill_level: int = 8) -> None:
    """Place an interactive Dione chess board directly in the current chat reply."""
    identifier = _text(game_id, "game_id", 80)
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", identifier):
        raise ValueError("game_id must contain only letters, numbers, underscores, or hyphens.")
    position = _text(fen, "fen", 120)
    label = _text(mood, "mood", 40).lower()
    if not isinstance(skill_level, int) or isinstance(skill_level, bool) or not 0 <= skill_level <= 20:
        raise ValueError("skill_level must be between 0 and 20.")
    _send({"kind": "artifact", "artifact": {"kind": "chess_board", "gameId": identifier, "fen": position, "mood": label, "skillLevel": skill_level, "waitingForHina": False, "active": True}})


def chess_move(uci_move: str, fen: str, skill_level: int, game_id: str, evaluation: str = "") -> None:
    """Send Stockfish's selected move to an active Dione chess board."""
    move = _text(uci_move, "uci_move", 5).lower()
    if not re.fullmatch(r"[a-h][1-8][a-h][1-8][qrbn]?", move):
        raise ValueError("uci_move must be a legal-looking UCI move such as e2e4 or e7e8q.")
    position = _text(fen, "fen", 120)
    if not isinstance(skill_level, int) or isinstance(skill_level, bool) or not 0 <= skill_level <= 20:
        raise ValueError("skill_level must be between 0 and 20.")
    identifier = _text(game_id, "game_id", 80)
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", identifier):
        raise ValueError("game_id must contain only letters, numbers, underscores, or hyphens.")
    score = _text(evaluation, "evaluation", 24) if evaluation else ""
    _send({
        "kind": "artifact",
        "artifact": {
            "kind": "chess_move",
            "uciMove": move,
            "fen": position,
            "gameId": identifier,
            "label": f"Dione played {move}",
            "description": f"Stockfish skill level {skill_level}/20",
            "evaluation": score,
        },
    })


def yt_feed(feed: str = "recommended", label: str = "YouTube Feed") -> None:
  """Render the interactive inline YouTube feed card inside the chat message."""
  clean_feed = str(feed or "recommended").strip().lower()
  if clean_feed not in ("recommended", "subs", "history", "watchlater", "liked"):
    clean_feed = "recommended"
  _send({
      "kind": "artifact",
      "artifact": {
          "kind": "yt_feed",
          "feed": clean_feed,
          "label": _text(label, "label", 120),
      },
  })
