import html as html_lib
import fnmatch
import hashlib
import importlib.metadata
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import time
import zipfile
import difflib
from datetime import datetime, timezone
from pathlib import Path
from gui import progress, output_dir, download, html, jsx, terminal_card, file_tree, diff_card

_CORE_DIRS = ("input_copies", "project", "exports", "logs", ".pylib", "meta", "uploads")
_MANIFEST_NAME = ".hina_manifest.json"
_MAX_ZIP_FILES = 5000
_MAX_ZIP_UNPACKED = 512 * 1024 * 1024
_NETWORK_COMMAND = re.compile(
    r"(?:\b(?:curl|wget)\b|\bgit\s+(?:clone|fetch|pull|submodule\s+update)\b|"
    r"\b(?:npm|npx)\b(?:\s+--?[\w=-]+)*\s+(?:install|i|ci|add|update|exec|create|init)\b|\bnpx\b|"
    r"\bpnpm\b(?:\s+--?[\w=-]+)*\s+(?:install|i|add|update|dlx|create|fetch)\b|"
    r"\byarn\b(?:\s+--?[\w=-]+)*\s+(?:install|add|upgrade|create|dlx)\b|\bbunx\b|"
    r"\bbun\b(?:\s+--?[\w=-]+)*\s+(?:install|add|x|create)\b|"
    r"\b(?:pip3?|python(?:3(?:\.\d+)?)?\s+-m\s+pip)\s+install\b|"
    r"\buv\s+(?:pip\s+install|add|sync|run\s+--with)\b|\bcargo\s+(?:install|add|update)\b|"
    r"\bgo\s+(?:install|get)\b|\bdotnet\s+(?:add\s+package|restore)\b)",
    re.IGNORECASE,
)


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _redact_sensitive(value: str) -> str:
    value = re.sub(r"(?i)(\b(?:api[_-]?key|access[_-]?token|secret|password|authorization)\b\s*[:=]\s*|\bbearer\s+)([^\s,;]+)", r"\1[REDACTED]", value)
    return re.sub(r"\b(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[A-Za-z0-9_-]{30,})\b", "[REDACTED]", value)


def _ensure_skeleton(root: Path, preserve_exports: bool = True) -> list[str]:
    """Restore required directories and a baseline manifest without deleting user data."""
    created: list[str] = []
    for name in _CORE_DIRS:
        directory = root / name
        if directory.is_symlink():
            directory.unlink(missing_ok=True)
            directory.mkdir(parents=True, exist_ok=True, mode=0o700)
            created.append(name)
        elif not directory.is_dir() and not directory.exists():
            directory.mkdir(parents=True, exist_ok=True, mode=0o700)
            created.append(name)
        elif not directory.is_dir():
            raise ValueError(f"Workspace core path {name!r} is not a directory; refusing to overwrite it.")
    manifest_path = root / _MANIFEST_NAME
    if manifest_path.is_symlink():
        manifest_path.unlink(missing_ok=True)
    if not manifest_path.is_file():
        manifest_path.write_text(json.dumps({"version": 1, "files": {}, "updatedAt": _now_iso()}, indent=2), encoding="utf-8")
        created.append(_MANIFEST_NAME)
    baseline_path = root / "meta" / "baseline.json"
    if baseline_path.is_symlink():
        baseline_path.unlink(missing_ok=True)
    if not baseline_path.is_file():
        baseline_path.write_text(json.dumps({"version": 1, "directories": list(_CORE_DIRS), "createdAt": _now_iso()}, indent=2), encoding="utf-8")
        created.append("meta/baseline.json")
    project = root / "project"
    copies = root / "input_copies"
    for snapshot in copies.iterdir():
        if not snapshot.is_file() or snapshot.is_symlink():
            continue
        original_name = re.sub(r"^[0-9a-f]{8}-[0-9a-f-]{27}--", "", snapshot.name, flags=re.IGNORECASE)
        if original_name == snapshot.name:
            continue
        restored = project / original_name
        if not restored.exists():
            restored.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            shutil.copy2(snapshot, restored)
            created.append(f"project/{original_name}")
    return created


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _manifest(root: Path | None = None) -> dict:
    root = root or _workspace_root()
    _ensure_skeleton(root)
    path = root / _MANIFEST_NAME
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, dict) and isinstance(data.get("files"), dict):
            return data
    except (OSError, json.JSONDecodeError):
        pass
    data = {"version": 1, "files": {}, "updatedAt": _now_iso()}
    path.write_text(json.dumps(data, indent=2), encoding="utf-8")
    return data


def _save_manifest(data: dict, root: Path | None = None) -> None:
    root = root or _workspace_root()
    data["updatedAt"] = _now_iso()
    # Independent skill calls may update the same session in parallel.
    tmp = root / f"{_MANIFEST_NAME}.{os.getpid()}.{time.time_ns()}.tmp"
    tmp.write_text(json.dumps(data, indent=2, sort_keys=True), encoding="utf-8")
    try:
        tmp.replace(root / _MANIFEST_NAME)
    finally:
        tmp.unlink(missing_ok=True)


def _refresh_manifest(root: Path | None = None) -> dict:
    root = root or _workspace_root()
    data = _manifest(root)
    records = data["files"]
    tracked = {key: value for key, value in records.items() if value.get("state") in {"original", "exported"}}
    active: set[str] = set()
    for directory in ("input_copies", "project", "exports"):
        base = root / directory
        if not base.is_dir():
            continue
        for path in base.rglob("*"):
            if not path.is_file() or path.is_symlink():
                continue
            rel = path.relative_to(root).as_posix()
            if rel == _MANIFEST_NAME:
                continue
            active.add(rel)
            digest = _sha256(path)
            prior = records.get(rel, {})
            state = "exported" if directory == "exports" else ("original" if directory == "input_copies" else ("modified" if prior.get("originalSha256") and digest != prior.get("originalSha256") else prior.get("state", "added")))
            if directory == "project" and not prior.get("originalSha256"):
                state = "added"
            info = path.stat()
            updated_at = prior.get("updatedAt") if prior.get("sha256") == digest else datetime.fromtimestamp(info.st_mtime, timezone.utc).isoformat(timespec="seconds")
            records[rel] = {
                **prior,
                "state": state,
                "size": info.st_size,
                "sha256": digest,
                "updatedAt": updated_at,
            }
            if directory == "input_copies":
                project_rel = f"project/{path.relative_to(base).as_posix()}"
                project_copy = root / project_rel
                if not project_copy.exists():
                    project_copy.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
                    shutil.copy2(path, project_copy)
                    records[project_rel] = {"state": "original", "size": path.stat().st_size, "sha256": digest, "originalSha256": digest, "updatedAt": _now_iso()}
                    active.add(project_rel)
    for rel, prior in list(records.items()):
        if rel.startswith("project/") and rel not in active and prior.get("state") not in {"deleted", "exported"}:
            records[rel] = {**prior, "state": "deleted", "updatedAt": _now_iso()}
    _save_manifest(data, root)
    return data


def _output_root() -> Path:
    """Return the user's persistent skill output folder."""
    return output_dir().resolve()


def _workspace_root() -> Path:
    """Return this conversation's persistent working folder."""
    output_root = _output_root()
    configured = os.environ.get("HINA_SESSION_DIR", "").strip()
    root = Path(configured).expanduser().resolve() if configured else output_root
    if root != output_root and not root.is_relative_to(output_root):
        raise ValueError("The session workspace must stay inside the private output folder.")
    root.mkdir(parents=True, exist_ok=True)
    root.chmod(0o700)
    _ensure_skeleton(root)
    return root


def _session_file_refs() -> list[dict[str, str]]:
    raw_json = os.environ.get("HINA_SESSION_FILE_REFS_JSON", "").strip()
    input_dir = os.environ.get("HINA_INPUT_DIR", "").strip()
    if not raw_json or not input_dir:
        return []
    try:
        items = json.loads(raw_json)
    except json.JSONDecodeError:
        return []
    if not isinstance(items, list):
        return []
    input_root = Path(input_dir).expanduser().resolve()
    refs: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in items:
        if not isinstance(item, dict):
            continue
        file_id = str(item.get("id", ""))
        filename = Path(str(item.get("filename", "upload")).replace("\\", "/")).name
        if not re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", file_id, re.IGNORECASE):
            continue
        if not filename or filename in {".", ".."} or file_id in seen:
            continue
        seen.add(file_id)
        refs.append({
            "id": file_id,
            "filename": filename,
            "input_path": str(input_root / f"{file_id}--{filename}"),
            "mime_type": str(item.get("mimeType", "application/octet-stream"))[:120],
        })
    return refs


def _sync_uploads(root: Path) -> list[str]:
    """Copy only files attached to this conversation, and never replace edits."""
    refs = _session_file_refs()
    synced: list[str] = []
    if refs:
        uploads_dir = root / "uploads"
        uploads_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        for ref in refs:
            src = Path(ref["input_path"])
            name = f"{ref['id']}--{ref['filename']}"
            dest = uploads_dir / name
            if src.is_file() and not dest.exists():
                shutil.copy2(src, dest)
            if dest.is_file():
                synced.append(f"uploads/{name}")
                original = root / "input_copies" / name
                if not original.exists():
                    shutil.copy2(dest, original)
                active = root / "project" / ref["filename"]
                if not active.exists():
                    active.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
                    shutil.copy2(original, active)
                manifest = _manifest(root)
                digest = _sha256(original)
                manifest["files"][f"input_copies/{name}"] = {"state": "original", "size": original.stat().st_size, "sha256": digest, "updatedAt": _now_iso()}
                project_rel = f"project/{ref['filename']}"
                manifest["files"].setdefault(project_rel, {"state": "original", "size": active.stat().st_size, "sha256": _sha256(active), "originalSha256": digest, "updatedAt": _now_iso(), "originUpload": ref["id"]})
                _save_manifest(manifest, root)
    return synced


def _safe_rel_path(rel_path: str) -> Path:
    cleaned = rel_path.replace("\\", "/").strip().lstrip("/")
    parts = [p for p in cleaned.split("/") if p not in {"", ".", ".."}]
    if not parts:
        raise ValueError(f"Invalid relative path: {rel_path!r}")
    return Path(*parts)


def _resolve_in_workspace(rel_path: str) -> Path:
    root = _workspace_root()
    target = (root / _safe_rel_path(rel_path)).resolve()
    if not target.is_relative_to(root):
        raise ValueError("Path escapes workspace boundary.")
    return target


def _file_metadata(base: Path, limit: int = 200, exclude_top_level: set[str] | None = None) -> list[dict]:
    excluded = exclude_top_level or set()
    files: list[dict] = []
    if not base.is_dir():
        return files
    for item in sorted(base.rglob("*")):
        try:
            relative = item.relative_to(base)
            if (
                not item.is_file()
                or item.is_symlink()
                or (relative.parts and relative.parts[0] in excluded)
                or ".metadata" in relative.parts
            ):
                continue
            info = item.stat()
            files.append({
                "path": relative.as_posix(),
                "bytes": info.st_size,
                "modified": int(info.st_mtime),
                "extension": item.suffix.lower(),
            })
            if len(files) >= limit:
                break
        except OSError:
            continue
    return files


def _render_terminal_card(title: str, command: str, output: str, exit_code: int, duration_ms: float) -> None:
    """Render a compact terminal card in Hina's chat UI."""
    badge_color = "#22c55e" if exit_code == 0 else "#ef4444"
    status = f"EXIT {exit_code}"
    doc = f"""<!DOCTYPE html>
<html><head><style>
  body {{ background:#090d16; color:#e2e8f0; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; padding:14px; margin:0; font-size:12.5px; }}
  .top {{ display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #1e293b; padding-bottom:8px; margin-bottom:10px; font-family:system-ui,sans-serif; }}
  .badge {{ background:{badge_color}22; color:{badge_color}; border:1px solid {badge_color}55; padding:2px 8px; border-radius:999px; font-weight:600; font-size:11px; }}
  .cmd {{ color:#38bdf8; margin-bottom:8px; white-space:pre-wrap; word-break:break-all; }}
  pre {{ margin:0; background:#0f172a; padding:10px; border-radius:6px; white-space:pre-wrap; line-height:1.45; max-height:240px; overflow:auto; }}
</style></head>
<body>
  <div class="top">
    <span><strong>{html_lib.escape(title)}</strong> · {duration_ms} ms</span>
    <span class="badge">{status}</span>
  </div>
  <div class="cmd">$ {html_lib.escape(command)}</div>
  <pre>{html_lib.escape(output.strip() or "(no output)")}</pre>
</body></html>"""
    html(doc, title=title, height=320)


# ---------------------------------------------------------------------------
# 1. Token-Lean Workspace Map (Metadata Only, Zero File Dumps)
# ---------------------------------------------------------------------------

def workspace_overview() -> dict:
    """List this chat's files and persistent output files without reading file bodies."""
    progress("Checking this chat's workspace and output files...")
    root = _workspace_root()
    synced_uploads = _sync_uploads(root)
    output_root = _output_root()

    pkgs = sorted(
        dist.metadata["Name"]
        for dist in importlib.metadata.distributions()
        if dist.metadata.get("Name")
    )[:60]

    return {
        "cwd": str(root),
        "os": f"{platform.system()} {platform.release()}",
        "python": platform.python_version(),
        "runtime_tools": {
            name: tool_path
            for name in ("node", "npm", "npx", "pnpm", "yarn", "bun", "python3", "uv", "git")
            if (tool_path := shutil.which(name))
        },
        "uploaded_files": synced_uploads,
        "workspace_files": _file_metadata(root),
        "output_files": _file_metadata(output_root, exclude_top_level={"sessions"}),
        "installed_packages_sample": pkgs,
        "token_saving_hint": "Use list_files for a focused listing and inspect_code_slice or run_shell to read only the needed part of a file.",
    }


def list_files(location: str = "session", pattern: str = "", limit: int = 100) -> dict:
    """List files in this session, the user's output folder, or the upload inbox; never reads contents."""
    if not isinstance(location, str) or location not in {"session", "output", "input"}:
        return {"error": "location must be session, output, or input."}
    pattern = pattern.strip().lower() if isinstance(pattern, str) else ""
    try:
        limit = max(1, min(200, int(limit)))
    except (TypeError, ValueError):
        return {"error": "limit must be an integer between 1 and 200."}

    if location == "session":
        root = _workspace_root()
        _sync_uploads(root)
        records = _file_metadata(root, limit=5000)
    elif location == "output":
        root = _output_root()
        records = _file_metadata(root, limit=5000, exclude_top_level={"sessions"})
    else:
        input_dir = os.environ.get("HINA_INPUT_DIR", "").strip()
        root = Path(input_dir).expanduser().resolve() if input_dir else Path()
        records = []
        if input_dir and root.is_dir():
            for item in sorted(root.iterdir()):
                try:
                    if not item.is_file() or item.is_symlink():
                        continue
                    match = re.match(r"^([0-9a-f-]{36})--(.+)$", item.name, re.IGNORECASE)
                    info = item.stat()
                    file_id = match.group(1) if match else ""
                    session_copy = _workspace_root() / "uploads" / item.name
                    mime_type = "application/octet-stream"
                    if file_id:
                        try:
                            metadata = json.loads((root / ".metadata" / f"{file_id}.json").read_text(encoding="utf-8"))
                            if isinstance(metadata.get("mimeType"), str):
                                mime_type = metadata["mimeType"]
                        except (OSError, json.JSONDecodeError):
                            pass
                    records.append({
                        "id": file_id,
                        "filename": match.group(2) if match else item.name,
                        "path": f"input/{item.name}",
                        "bytes": info.st_size,
                        "modified": int(info.st_mtime),
                        "mime_type": mime_type,
                        "session_copy": session_copy.is_file(),
                        "session_path": f"uploads/{item.name}" if session_copy.is_file() else "",
                    })
                except OSError:
                    continue

    if pattern:
        records = [item for item in records if fnmatch.fnmatch(item["path"].lower(), pattern) or pattern in Path(item["path"]).name.lower()]
    truncated = len(records) > limit
    return {"location": location, "files": records[:limit], "count": min(len(records), limit), "truncated": truncated}


def remove_input_file(file_id: str) -> dict:
    """Remove one input upload after preserving it in this chat's workspace."""
    if not isinstance(file_id, str) or not re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", file_id, re.IGNORECASE):
        return {"error": "Pass the upload id returned by list_files(location='input')."}
    input_dir = os.environ.get("HINA_INPUT_DIR", "").strip()
    if not input_dir:
        return {"error": "The private input folder is unavailable in this skill run."}
    input_root = Path(input_dir).expanduser().resolve()
    matches = [item for item in input_root.glob(f"{file_id}--*") if item.is_file() and not item.is_symlink()]
    if not matches:
        return {"status": "already_removed", "file_id": file_id}
    source = matches[0].resolve()
    if not source.is_relative_to(input_root):
        return {"error": "That upload path is outside the user's input folder."}

    preserved = import_input_file(file_id)
    if preserved.get("status") not in {"imported", "already_in_session"}:
        return {"error": str(preserved.get("error", "The session copy could not be verified; the original upload was kept."))}
    metadata_source = input_root / ".metadata" / f"{file_id}.json"
    try:
        source.unlink()
        metadata_source.unlink(missing_ok=True)
    except OSError as error:
        return {"error": f"The session copy is safe, but the input upload could not be removed: {error}"}
    progress(f"Removed the original upload for {source.name}; its session copy is retained.")
    return {"status": "removed", "file_id": file_id, "filename": source.name.split("--", 1)[-1], "session_path": preserved.get("session_path", "")}


def import_input_file(file_id: str) -> dict:
    """Copy one input upload into this chat's persistent workspace without deleting the original."""
    if not isinstance(file_id, str) or not re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", file_id, re.IGNORECASE):
        return {"error": "Pass the upload id returned by list_files(location='input')."}
    input_dir = os.environ.get("HINA_INPUT_DIR", "").strip()
    if not input_dir:
        return {"error": "The private input folder is unavailable in this skill run."}
    input_root = Path(input_dir).expanduser().resolve()
    matches = [item for item in input_root.glob(f"{file_id}--*") if item.is_file() and not item.is_symlink()]
    if not matches:
        existing = _workspace_root() / "uploads"
        retained = next((item for item in existing.glob(f"{file_id}--*") if item.is_file() and not item.is_symlink()), None)
        if retained:
            return {"status": "already_in_session", "file_id": file_id, "session_path": retained.relative_to(_workspace_root()).as_posix()}
        return {"error": "The input file no longer exists and has no copy in this conversation's workspace."}
    source = matches[0].resolve()
    if not source.is_relative_to(input_root):
        return {"error": "That upload path is outside the user's input folder."}

    root = _workspace_root()
    _sync_uploads(root)
    session_copy = root / "uploads" / source.name
    session_copy.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    if session_copy.is_symlink():
        return {"error": "The session path is not a safe regular file; the original upload was kept."}
    if not session_copy.exists():
        shutil.copy2(source, session_copy)
    if not session_copy.is_file():
        return {"error": "The session copy could not be verified; the original upload was kept."}

    metadata_source = input_root / ".metadata" / f"{file_id}.json"
    metadata_target = root / ".metadata" / f"{file_id}.json"
    try:
        if metadata_source.is_file() and not metadata_target.exists():
            metadata_target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            shutil.copy2(metadata_source, metadata_target)
    except OSError as error:
        return {"error": f"The file was copied, but its metadata could not be preserved: {error}"}
    return {"status": "imported", "file_id": file_id, "filename": source.name.split("--", 1)[-1], "session_path": f"uploads/{source.name}"}


def export_file(rel_path: str, filename: str = "", title: str = "") -> dict:
    """Copy a finished session file into the user output folder and show a download card."""
    source = _resolve_in_workspace(rel_path)
    if not source.is_file() or source.is_symlink():
        return {"error": f"Session file not found: {rel_path}"}
    requested = filename.strip() or source.name
    safe_name = Path(requested.replace("\\", "/")).name
    safe_name = re.sub(r"[\x00-\x1f\x7f]", "_", safe_name).strip(" .")
    if not safe_name or safe_name in {".", ".."}:
        return {"error": "filename must be a valid single file name."}

    session_exports = _workspace_root() / "exports"
    user_exports = _output_root() / "exports"
    session_exports.mkdir(parents=True, exist_ok=True, mode=0o700)
    user_exports.mkdir(parents=True, exist_ok=True, mode=0o700)
    stem, suffix = Path(safe_name).stem, Path(safe_name).suffix
    number = 1
    while True:
        candidate = safe_name if number == 1 else f"{stem}-{number}{suffix}"
        if not (session_exports / candidate).exists() and not (user_exports / candidate).exists():
            break
        number += 1
    target = session_exports / candidate
    shutil.copy2(source, target)
    shutil.copy2(source, user_exports / candidate)
    manifest = _manifest()
    rel_export = f"exports/{target.name}"
    manifest["files"][rel_export] = {"state": "exported", "size": target.stat().st_size, "sha256": _sha256(target), "updatedAt": _now_iso(), "source": rel_path}
    _save_manifest(manifest)
    download(target.name, title=title.strip() or target.name, description=f"Exported from this chat: {rel_path}")
    return {"status": "exported", "path": f"exports/{target.name}", "filename": target.name}


def workspace_status() -> dict:
    """Return a compact manifest summary grouped by file state."""
    data = _refresh_manifest()
    grouped = {key: [] for key in ("Modified", "Added", "Deleted", "Original", "Exported")}
    state_names = {"modified": "Modified", "added": "Added", "deleted": "Deleted", "original": "Original", "exported": "Exported"}
    for path, item in sorted(data["files"].items()):
        group = state_names.get(item.get("state"))
        if group:
            grouped[group].append({"path": path, "size": item.get("size", 0), "sha256": item.get("sha256", ""), "updatedAt": item.get("updatedAt", ""), "originZip": item.get("originZip")})
    return {"workspace": "/workspace", "groups": grouped, "counts": {name: len(files) for name, files in grouped.items()}}


def diff_file(rel_path: str) -> dict:
    """Show a unified diff from the immutable input copy or initial project snapshot."""
    rel = _safe_rel_path(rel_path).as_posix()
    if rel.startswith("project/"):
        rel = rel[len("project/"):]
    project_path = _resolve_in_workspace(f"project/{rel}")
    original_path = _resolve_in_workspace(f"input_copies/{rel}")
    data = _manifest()
    record = data["files"].get(f"project/{rel}", {})
    if not original_path.is_file() and isinstance(record.get("originUpload"), str):
        candidates = list((_workspace_root() / "input_copies").glob(f"{record['originUpload']}--*"))
        original_path = candidates[0] if candidates else original_path
    if not original_path.is_file():
        candidate = record
        original_hash = candidate.get("originalSha256")
        if not original_hash:
            state = candidate.get("state", "added")
            diff_card(f"project/{rel}", "", state if state in {"modified", "added", "deleted", "original", "exported"} else "added")
            return {"path": rel, "state": state, "diff": "", "message": "No original snapshot exists; this file is new."}
        diff_card(f"project/{rel}", "", "modified")
        return {"path": rel, "state": candidate.get("state", "unknown"), "diff": "", "message": "The initial snapshot is unavailable."}
    before = original_path.read_text(encoding="utf-8", errors="replace").splitlines(keepends=True)
    after = project_path.read_text(encoding="utf-8", errors="replace").splitlines(keepends=True) if project_path.is_file() else []
    patch = "".join(difflib.unified_diff(before, after, fromfile=f"input_copies/{rel}", tofile=f"project/{rel}"))
    state = "modified" if project_path.exists() and patch else "deleted" if not project_path.exists() else "original"
    diff_card(f"project/{rel}", patch[:100_000], state)
    return {"path": rel, "state": state, "diff": patch[:100_000]}


def extract_zip(file_id_or_path: str, dest: str = "project") -> dict:
    """Safely extract a workspace ZIP after enforcing traversal and size limits."""
    if dest != "project":
        return {"error": "dest must be project."}
    source_path = file_id_or_path
    if re.fullmatch(r"[0-9a-f]{8}-[0-9a-f-]{27}", file_id_or_path, re.IGNORECASE):
        matches = list((_workspace_root() / "uploads").glob(f"{file_id_or_path}--*"))
        if matches:
            source_path = matches[0].relative_to(_workspace_root()).as_posix()
    source = _resolve_in_workspace(source_path)
    if not source.is_file() or not zipfile.is_zipfile(source):
        return {"error": "ZIP file was not found or is invalid."}
    target_root = _resolve_in_workspace("project")
    created_files: list[Path] = []
    total_written = 0
    try:
        with zipfile.ZipFile(source) as archive:
            members = archive.infolist()
            if len(members) > _MAX_ZIP_FILES or sum(item.file_size for item in members) > _MAX_ZIP_UNPACKED:
                return {"error": "ZIP exceeds the safe extraction limits (5,000 files or 512 MiB expanded)."}
            cleaned = []
            seen_members: set[str] = set()
            for member in members:
                name = member.filename.replace("\\", "/")
                path = Path(name)
                mode = member.external_attr >> 16
                file_type = mode & 0o170000
                if not name or path.is_absolute() or re.match(r"^[A-Za-z]:", name) or any(part in {"..", ""} for part in path.parts) or file_type not in {0, 0o100000, 0o040000}:
                    return {"error": f"Unsafe archive member rejected: {member.filename[:160]}"}
                destination = (target_root / path).resolve()
                if not destination.is_relative_to(target_root):
                    return {"error": "ZIP contains a path outside the project directory."}
                relative = destination.relative_to(target_root).as_posix()
                if relative in seen_members:
                    return {"error": f"ZIP contains duplicate path: {relative}"}
                seen_members.add(relative)
                if not member.is_dir() and destination.exists():
                    return {"error": f"Extraction would overwrite an existing project file: {relative}. Move or rename it first."}
                cleaned.append((member, destination))
            for member, destination in cleaned:
                if member.is_dir():
                    destination.mkdir(parents=True, exist_ok=True, mode=0o700)
                    continue
                destination.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
                created_files.append(destination)
                with archive.open(member) as reader, destination.open("xb") as writer:
                    while chunk := reader.read(1024 * 1024):
                        total_written += len(chunk)
                        if total_written > _MAX_ZIP_UNPACKED:
                            raise ValueError("Archive expanded beyond the 512 MiB safety limit.")
                        writer.write(chunk)
    except (OSError, ValueError, zipfile.BadZipFile, RuntimeError) as error:
        for created in reversed(created_files):
            try:
                created.unlink(missing_ok=True)
            except OSError:
                pass
        return {"error": f"ZIP extraction failed: {error}"}
    manifest = _manifest()
    extracted = []
    for _member, destination in cleaned:
        if destination.is_file():
            rel = destination.relative_to(_workspace_root()).as_posix()
            manifest["files"][rel] = {"state": "added", "size": destination.stat().st_size, "sha256": _sha256(destination), "updatedAt": _now_iso(), "originZip": file_id_or_path}
            extracted.append(destination.relative_to(target_root).as_posix())
    _save_manifest(manifest)
    file_tree(extracted, title=f"ZIP contents · {len(extracted)} files")
    return {"status": "extracted", "count": len(extracted), "files": extracted[:200], "truncated": len(extracted) > 200}


def export_changes(mode: str = "changed_or_zip") -> dict:
    """Export modified/new project files individually or as a clean project archive."""
    if mode not in {"changed_or_zip", "files", "zip"}:
        return {"error": "mode must be changed_or_zip, files, or zip."}
    status = workspace_status()
    changed = [item["path"] for name in ("Modified", "Added") for item in status["groups"][name] if item["path"].startswith("project/")]
    if mode == "zip" or (mode == "changed_or_zip" and any(Path(path).suffix.lower() == ".zip" for path in changed)):
        root = _resolve_in_workspace("project")
        exports = _resolve_in_workspace("exports")
        name = f"project-{int(time.time())}.zip"
        archive_path = exports / name
        excluded = {".pylib", "__pycache__", "node_modules"}
        with zipfile.ZipFile(archive_path, "w", zipfile.ZIP_DEFLATED) as archive:
            for path in sorted(root.rglob("*")):
                if path.is_symlink() or not path.is_file() or any(part in excluded for part in path.relative_to(root).parts):
                    continue
                archive.write(path, path.relative_to(root).as_posix())
        manifest = _manifest()
        manifest["files"][f"exports/{name}"] = {"state": "exported", "size": archive_path.stat().st_size, "sha256": _sha256(archive_path), "updatedAt": _now_iso(), "source": "project/"}
        _save_manifest(manifest)
        download(name, title=name, description="Clean project archive")
        return {"status": "exported", "path": f"exports/{name}", "filename": name}
    results = [export_file(path, title=Path(path).name) for path in changed]
    return {"status": "exported", "files": results, "count": sum(1 for item in results if item.get("status") == "exported")}


def reset_workspace(preserve_exports: bool = True) -> dict:
    """Reset the editable project and logs, restore input copies, and optionally preserve exports."""
    if not preserve_exports and os.environ.get("HINA_ALLOW_DESTRUCTIVE_RESET") != "1":
        return {"error": "Destructive reset requires an approved permission and is currently disabled."}
    root = _workspace_root()
    if preserve_exports:
        for name in ("project", "logs", ".pylib"):
            target = root / name
            if target.exists() and not target.is_symlink():
                shutil.rmtree(target)
    else:
        manifest = _manifest(root)
        exported_names = [Path(rel).name for rel, item in manifest["files"].items() if rel.startswith("exports/") and item.get("state") == "exported"]
        global_exports = _output_root() / "exports"
        for name in exported_names:
            for candidate in (root / "exports" / name, global_exports / name):
                if candidate.is_file() and not candidate.is_symlink():
                    candidate.unlink()
        for name in ("input_copies", "project", "exports", "logs", ".pylib", "uploads"):
            path = root / name
            if path.exists():
                shutil.rmtree(path)
    restored = _ensure_skeleton(root)
    _save_manifest({"version": 1, "files": {}, "updatedAt": _now_iso()}, root)
    if preserve_exports:
        _refresh_manifest(root)
    return {"status": "ready", "created": restored, "preserved_exports": preserve_exports}


# ---------------------------------------------------------------------------
# 2. Sandboxed Linux Terminal Inside Workspace (sed, grep, cat << 'EOF', python)
# ---------------------------------------------------------------------------

def run_shell(
    command: str,
    timeout_seconds: int = 30,
    max_output_chars: int = 4000,
    show_card: bool = True,
) -> dict:
    """Execute a Linux shell command in an isolated Bubblewrap workspace.

    Batch related inspection, setup, and verification into one call where practical;
    do not probe optional package managers with separate help/version calls. Commands
    that fetch code or dependencies use the workspace network permission policy.

    Ideal for:
    - Surgical edits: `sed -i 's/old/new/g' app.py` or `cat << 'EOF' > src/main.py ... EOF`
    - Targeted inspection: `sed -n '1,60p' app.py`, `grep -rn "def " src/`, `wc -l *.py`
    - Running & debugging Python: `python3 main.py` or `pytest -q`
    Full redacted output is saved under logs/ while the model receives a compact preview.
    """
    if not command or not command.strip():
        return {"error": "command cannot be empty."}

    root = _workspace_root()
    _sync_uploads(root)
    project_root = root / "project"
    before = {p.relative_to(root).as_posix(): _sha256(p) for p in project_root.rglob("*") if p.is_file() and not p.is_symlink()}

    sandbox = shutil.which("bwrap")
    if not sandbox:
        return {"error": "The sandboxed terminal needs Bubblewrap (bwrap), which is not installed. The command was not run."}

    # Guard against obvious path escapes outside the isolated workspace
    if re.search(r"(^|\s)(cd\s+/|rm\s+-rf\s+/|\.\./\.\./)", command):
        return {"error": "Command blocked: stay inside the workspace directory."}

    timeout_seconds = max(1, min(120, int(timeout_seconds)))
    max_output_chars = max(500, min(12000, int(max_output_chars)))

    short_label = _redact_sensitive(command.strip().splitlines()[0][:60])
    progress(f"Terminal: {short_label}")

    network_policy = os.environ.get("HINA_SANDBOX_NETWORK_POLICY", "allow").strip().lower()
    if network_policy not in {"off", "ask", "allow"}:
        network_policy = "off"
    if _NETWORK_COMMAND.search(command) and network_policy in {"off", "ask"}:
        message = "Network access is turned off for this workspace." if network_policy == "off" else "This command needs network access. Approve it in the permission prompt, or change the workspace network policy in Settings."
        return {"ok": False, "error": message, "network_required": True, "network_policy": network_policy}
    command_args = [
        sandbox,
        "--die-with-parent",
        "--unshare-user", "--unshare-pid", "--unshare-ipc", "--unshare-uts",
        "--ro-bind", "/usr", "/usr",
    ]
    if network_policy in {"off", "ask"}:
        command_args.insert(3, "--unshare-net")
    host_paths: list[str] = []
    raw_host_paths = os.environ.get("HINA_HOST_READONLY_PATHS_JSON", "")
    if raw_host_paths:
        try:
            parsed_paths = json.loads(raw_host_paths)
            if isinstance(parsed_paths, list):
                host_paths = [str(item) for item in parsed_paths[:10] if isinstance(item, str)]
        except json.JSONDecodeError:
            host_paths = []
    if host_paths:
        command_args.extend(["--dir", "/host"])
        for index, configured in enumerate(host_paths):
            candidate = Path(configured).expanduser().resolve()
            if candidate.is_dir() and candidate != Path("/"):
                command_args.extend(["--ro-bind", str(candidate), f"/host/path-{index + 1}"])
    for system_path in ("/bin", "/sbin", "/lib", "/lib64", "/etc"):
        if Path(system_path).exists():
            command_args.extend(["--ro-bind", system_path, system_path])
    # /etc/resolv.conf is commonly a symlink into /run/systemd/resolve. We
    # bind /etc above, but intentionally leave /run private; mount only the
    # resolved DNS config so network-enabled workspace commands can resolve hosts.
    try:
        resolver_config = Path("/etc/resolv.conf").resolve(strict=True)
        run_dir = Path("/run")
        if network_policy == "allow" and resolver_config.is_file() and resolver_config.is_relative_to(run_dir):
            for directory in reversed(resolver_config.parents):
                if directory == Path("/"):
                    continue
                if directory == run_dir or directory.is_relative_to(run_dir):
                    command_args.extend(["--dir", str(directory)])
            command_args.extend(["--ro-bind", str(resolver_config), str(resolver_config)])
    except OSError:
        pass
    project_venv = Path.cwd().resolve() / ".venv"
    venv_path_prefix = "/opt/hina-venv/bin:" if project_venv.is_dir() else ""
    command_args.extend(["--tmpfs", "/opt"])
    if project_venv.is_dir():
        command_args.extend(["--ro-bind", str(project_venv), "/opt/hina-venv"])
    pylib_dir = root / ".pylib"
    pylib_dir.mkdir(parents=True, exist_ok=True)
    command_args.extend([
        "--dev", "/dev",
        "--proc", "/proc",
        "--tmpfs", "/tmp",
        "--dir", "/workspace",
        "--bind", str(root), "/workspace",
        "--ro-bind", str(root / "input_copies"), "/workspace/input_copies",
        "--ro-bind", str(root / "uploads"), "/workspace/uploads",
        "--ro-bind", str(root / "meta"), "/workspace/meta",
        "--ro-bind", str(root / _MANIFEST_NAME), f"/workspace/{_MANIFEST_NAME}",
        "--chdir", "/workspace/project",
        "--clearenv",
        "--setenv", "PATH", f"{venv_path_prefix}/usr/local/bin:/usr/bin:/bin",
        "--setenv", "HOME", "/workspace",
        "--setenv", "TMPDIR", "/tmp",
        "--setenv", "UV_CACHE_DIR", "/tmp/uv-cache",
        "--setenv", "PYTHONPATH", "/workspace/.pylib",
        "--setenv", "PYTHONUNBUFFERED", "1",
    ])
    if network_policy == "allow":
        for key in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "all_proxy", "no_proxy", "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS", "REQUESTS_CA_BUNDLE"):
            value = os.environ.get(key)
            if value:
                command_args.extend(["--setenv", key, value])
    command_args.extend(["--", "/bin/bash", "--noprofile", "--norc", "-c", command])
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "LANG": os.environ.get("LANG", "C.UTF-8")}

    start = time.perf_counter()
    stdout_raw = ""
    stderr_raw = ""
    try:
        proc = subprocess.run(
            command_args,
            cwd=str(root),
            env=env,
            capture_output=True,
            text=True,
            timeout=timeout_seconds,
        )
        duration_ms = round((time.perf_counter() - start) * 1000, 1)
        exit_code = proc.returncode
        stdout_raw = proc.stdout
        stderr_raw = proc.stderr
        combined = stdout_raw
        if stderr_raw:
            combined += ("\n--- STDERR ---\n" if combined else "") + stderr_raw
    except subprocess.TimeoutExpired as exc:
        duration_ms = round((time.perf_counter() - start) * 1000, 1)
        exit_code = -1
        out_part = exc.stdout if isinstance(exc.stdout, str) else ""
        stdout_raw = out_part
        stderr_raw = ""
        combined = f"{out_part}\nTimeoutExpired: Command exceeded {timeout_seconds}s."

    combined = _redact_sensitive(combined)
    if re.search(r"\b(?:EAI_AGAIN|ENOTFOUND|Temporary failure in name resolution|getaddrinfo)\b", combined, re.IGNORECASE):
        if network_policy == "allow":
            diagnostic = "Workspace network diagnostic: network access was allowed, but DNS resolution failed. Check the host connection, DNS, or proxy settings before retrying."
        else:
            diagnostic = f"Workspace network diagnostic: DNS resolution failed while the network policy is {network_policy}. If this operation needs network access, approve its network request or change the workspace network policy in Settings."
        combined += f"\n\n{diagnostic}"
    stderr_preview = _redact_sensitive(stderr_raw)
    if len(stderr_preview) > 4000:
        stderr_preview = stderr_preview[:2000] + "\n... stderr truncated ...\n" + stderr_preview[-1900:]
    stdout_safe = _redact_sensitive(stdout_raw)
    stdout_lines = stdout_safe.splitlines()
    stdout_preview = "\n".join(stdout_lines[:40] + ([f"... [{len(stdout_lines) - 80} lines omitted] ..."] + stdout_lines[-40:] if len(stdout_lines) > 80 else []))
    if len(stdout_preview) > max_output_chars:
        half = max_output_chars // 2
        stdout_preview = stdout_preview[:half] + "\n... stdout preview truncated ...\n" + stdout_preview[-half:]
    total_lines = len(combined.splitlines())
    if total_lines > 80:
        lines = combined.splitlines()
        combined_trimmed = "\n".join(lines[:40] + [f"... [{total_lines - 80} lines omitted; full output is in logs] ..."] + lines[-40:])
        truncated = True
    elif len(combined) > max_output_chars:
        half = max_output_chars // 2
        omitted = len(combined) - max_output_chars
        combined_trimmed = combined[:half] + f"\n\n... [{omitted} chars omitted; full output is in logs] ...\n\n" + combined[-half:]
        truncated = True
    else:
        combined_trimmed = combined
        truncated = False

    sequence = time.time_ns()
    log_name = f"cmd_{sequence}.log"
    safe_command = _redact_sensitive(command)
    (root / "logs" / log_name).write_text(
        f"$ {safe_command[:400]}\nexit_code={exit_code}\nduration_ms={duration_ms}\n\n{combined}",
        encoding="utf-8",
    )
    after = {p.relative_to(root).as_posix(): _sha256(p) for p in project_root.rglob("*") if p.is_file() and not p.is_symlink()}
    changed_files = sorted(path for path in set(before) | set(after) if before.get(path) != after.get(path))
    repaired = _ensure_skeleton(root)
    if repaired:
        progress("Workspace recovery rebuilt missing folders and restored available input copies: " + ", ".join(repaired[:8]))
        after = {p.relative_to(root).as_posix(): _sha256(p) for p in project_root.rglob("*") if p.is_file() and not p.is_symlink()}
        changed_files = sorted(path for path in set(before) | set(after) if before.get(path) != after.get(path))
    _refresh_manifest(root)

    if show_card:
        terminal_card(safe_command[:400], exit_code, duration_ms, stdout_preview, stderr_preview=stderr_preview, truncated=truncated, total_lines=total_lines, log_path=f"logs/{log_name}", changed_files=changed_files)

    return {
        "ok": exit_code == 0,
        "exit_code": exit_code,
        "duration_ms": duration_ms,
        "truncated": truncated,
        "total_lines": total_lines,
        "command": safe_command[:400],
        "stdout_preview": stdout_preview,
        "stderr_preview": stderr_preview,
        "log_path": f"logs/{log_name}",
        "changed_files": changed_files,
        "output": combined_trimmed,
        "sandbox": "bubblewrap",
        "workspace": "/workspace",
    }


# ---------------------------------------------------------------------------
# 3. Token-Efficient Code Slicer & Pattern Search (Never Reads Full 10k Files)
# ---------------------------------------------------------------------------

def inspect_code_slice(
    rel_path: str,
    start_line: int = 1,
    end_line: int = 80,
    grep_pattern: str = "",
    context_lines: int = 3,
) -> dict:
    """Read only a specific line range OR grep matches with surrounding context from a file."""
    target = _resolve_in_workspace(rel_path)
    if not target.is_file():
        return {"error": f"File not found: {rel_path}"}

    progress(f"Inspecting slice of {rel_path}...")
    with open(target, "r", encoding="utf-8", errors="replace") as f:
        lines = f.readlines()

    total_lines = len(lines)

    # Mode A: Pattern search with context window
    if grep_pattern.strip():
        regex = re.compile(grep_pattern)
        matched_indices: set[int] = set()
        for idx, line in enumerate(lines):
            if regex.search(line):
                for c in range(max(0, idx - context_lines), min(total_lines, idx + context_lines + 1)):
                    matched_indices.add(c)

        if not matched_indices:
            return {"path": rel_path, "total_lines": total_lines, "matches": 0, "snippet": "(No matches)"}

        snippet_lines = []
        prev = -2
        for idx in sorted(matched_indices)[:160]:
            if idx > prev + 1 and snippet_lines:
                snippet_lines.append("   ...")
            snippet_lines.append(f"{idx + 1:4d} | {lines[idx].rstrip()}")
            prev = idx

        return {
            "path": rel_path,
            "total_lines": total_lines,
            "mode": "grep",
            "pattern": grep_pattern,
            "snippet": "\n".join(snippet_lines),
        }

    # Mode B: Exact line-range slice (capped at 200 lines max per call)
    s = max(1, int(start_line))
    e = min(total_lines, max(s, int(end_line)), s + 199)
    numbered = [f"{i:4d} | {lines[i - 1].rstrip()}" for i in range(s, e + 1)]

    return {
        "path": rel_path,
        "total_lines": total_lines,
        "shown_range": f"{s}-{e}",
        "snippet": "\n".join(numbered),
    }


# ---------------------------------------------------------------------------
# 4. Pinpoint HTML Preview & ZIP Packaging / Download
# ---------------------------------------------------------------------------

def preview_workspace_html(rel_path: str, height: int = 480) -> dict:
    """Load a workspace HTML file into Hina's live sandboxed preview card."""
    target = _resolve_in_workspace(rel_path)
    if not target.is_file():
        return {"error": f"HTML file not found: {rel_path}"}

    content = target.read_text(encoding="utf-8", errors="replace")
    if len(content) > 50_000:
        return {"error": f"{rel_path} is {len(content)} chars (50,000 char preview limit)."}

    progress(f"Loading live preview for {rel_path}...")
    html(content, title=f"Live Preview: {rel_path}", height=height)
    return {"status": "rendered", "path": rel_path}


def package_and_download(zip_name: str = "workspace_bundle.zip", subfolder: str = "") -> dict:
    """Zip the workspace (or subfolder) and emit a downloadable chat card."""
    root = _workspace_root()
    source = _resolve_in_workspace(subfolder) if subfolder.strip() else root
    if not source.is_dir():
        return {"error": f"Folder not found: {subfolder}"}

    safe_zip = re.sub(r"[^\w.\-]+", "_", Path(zip_name).name.strip()) or "workspace_bundle.zip"
    if not safe_zip.lower().endswith(".zip"):
        safe_zip += ".zip"

    dest_zip = root / safe_zip
    progress(f"Creating {safe_zip}...")
    count = 0
    with zipfile.ZipFile(dest_zip, "w", zipfile.ZIP_DEFLATED) as zf:
        for item in sorted(source.rglob("*")):
            if item.resolve() == dest_zip.resolve():
                continue
            rel = item.relative_to(source).as_posix()
            if item.is_dir():
                zf.writestr(rel.rstrip("/") + "/", "")
            else:
                zf.write(item, arcname=rel)
                count += 1

    download(safe_zip, title=safe_zip, description=f"Archive with {count} file(s)")
    return {"status": "ready", "zip_filename": safe_zip, "file_count": count}


def open_workspace_panel() -> dict:
    """Render an interactive JSX control card in chat."""
    tree = {
        "type": "Card",
        "props": {"title": "Hina Linux Workspace"},
        "children": [
            {
                "type": "Input",
                "props": {
                    "name": "command",
                    "label": "Shell Command (runs in workspace)",
                    "placeholder": "e.g., python3 main.py or ls -la",
                },
            },
            {
                "type": "Button",
                "props": {"label": "Run in Workspace", "variant": "primary", "submit": True},
            },
        ],
    }
    return jsx(tree, title="Workspace Terminal")
