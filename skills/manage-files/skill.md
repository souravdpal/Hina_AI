---
name: manage-files
description: Linux terminal workspace for writing/patching code with EOF/sed, slicing large files without wasting tokens, debugging Python, previewing HTML, and creating ZIPs.
functions:
  - workspace_overview
  - list_files
  - import_input_file
  - remove_input_file
  - export_file
  - run_shell
  - manage_workspace_container
  - inspect_code_slice
  - preview_workspace_html
  - package_and_download
  - open_workspace_panel
  - workspace_status
  - diff_file
  - extract_zip
  - export_changes
  - reset_workspace
---

# Dione Linux Terminal Workspace Rules

Each conversation has a persistent working folder under `sessions/<conversation-id>/` inside the private manage-files output folder. The workspace creates `input_copies/`, `project/`, `exports/`, `logs/`, and `.pylib/`; uploads are retained in `uploads/` for compatibility and snapshotted before editing. Work on copies in `project/`, keep originals immutable, and export only finished results.

The exact tool name for the terminal is `skill_manage_files_run_shell`; it runs in one persistent Docker container for this chat when the Docker daemon is available, with Bubblewrap as fallback. It starts in `/workspace/project`, keeps this chat's workspace mounted writable across commands and server restarts, and mounts `input_copies/`, `uploads/`, `meta/`, and the manifest read-only. Network access follows the configured policy; configured host folders are read-only and require approval, and host-reading commands use the isolated fallback. Common development ports are published on localhost with dynamically assigned host ports and stay mapped for the life of the container. Recognized development-server commands are detached automatically, their output is saved to `.runtime/`, and the terminal returns verified host URLs in its `servers` field. Never infer a host URL from a server's container-local `localhost` output or invent a fallback port. The container stays until `manage_workspace_container(action="destroy")` or `action="recreate"` is requested; recreating keeps workspace files.

Use your judgment about input cleanup: once a task is complete and the current session copy is verified, call `remove_input_file(file_id=...)` to clear the temporary original and reduce input-folder clutter. Keep the session copy for follow-up requests, and do not remove the original while processing is still underway, if preservation fails, or if the user asks to keep it. When edits are ready for the user, call `export_file(rel_path=..., filename=..., title=...)` to copy the current session version into `exports/` and show a download card. Never claim a file was removed or exported unless the function succeeds.

## Function: list_files

List file metadata without reading the contents. `location` is `session`, `output`, or `input`; optional `pattern` filters paths, and `limit` caps returned rows. Input listings include upload ids needed by `remove_input_file`.

## Function: import_input_file

Copy one upload from the user's input folder into this chat's persistent workspace without deleting the original. Pass the file id from `list_files(location="input")`, then inspect the returned `session_path`.

## Function: remove_input_file

Safely remove one file from the global input folder by its upload id. The function first keeps a verified copy under the current conversation's `uploads/` folder; the session version remains available for later inspection and edits.

## Function: export_file

Copy a finished file from the current session workspace to the persistent output folder and render a downloadable artifact. Pass the session-relative `rel_path`; `filename` and `title` are optional.

## Function: workspace_status

Return a compact list of modified, added, deleted, original, and exported files with sizes and hashes.

## Function: diff_file

Return and display a unified diff between the immutable input copy and `project/<rel_path>`. Accept a `project/` prefix in `rel_path`. New files have no original diff.

## Function: extract_zip

Safely extract a ZIP from the workspace into `project/`. Absolute paths, traversal paths, symlinks, archives over 5,000 members, and expanded contents over 512 MiB are rejected.

## Function: export_changes

Export changed project files individually, or package the project as a ZIP. ZIP output excludes `.pylib`, `__pycache__`, and `node_modules`.

## Function: reset_workspace

Restore the required directory skeleton and recover missing project copies from immutable input copies. A destructive reset that discards inputs is blocked unless the permission gate explicitly enables it.

## Function: manage_workspace_container

Inspect, destroy, or recreate this chat's persistent Docker environment. Destroying or recreating the container keeps the mounted workspace files. Use `action="recreate"` only when the environment itself needs a fresh start.

## Strict Token-Efficiency Discipline

Keep command output concise in chat; the full output is saved in the clickable Terminal log. If a task is interrupted, resume from existing files and logs instead of repeating completed commands.

Use the exact tool name and generated parameter schema shown in Dione's tool list. For example, call `skill_manage_files_run_shell` with `command`, optionally `timeout_seconds`, `max_output_chars`, and `show_card`; do not call a bare `run_shell` tool or guess arguments. The shell is a real Bash environment inside the per-chat Docker container when available, with Bubblewrap as fallback. If a package or command is missing, inspect the error, install or configure it inside the workspace when possible, and retry with a focused command.
1. **Never Dump Full Files:** Even if a file is 10,000 lines long, **never** run `cat big_file.py` without slicing.
   - Start with `list_files(location="session")` for the current chat's files, or use `workspace_overview()` for the workspace and runtime summary. `list_files` reports metadata only; it never loads file bodies.
   - Use `inspect_code_slice(rel_path="path/to/file", start_line=1, end_line=60)` or `inspect_code_slice(rel_path="path/to/file", grep_pattern="def target_fn")` to read only the exact window you need.
   - Or run targeted Linux commands in `run_shell` from `project/`: `grep -rn "pattern" src/`, `sed -n '120,165p' app.py`, `head -n 40 data.csv`, `tail -n 30 error.log`.
2. **Write & Edit Files Like a Linux Engineer:**
   - Create multi-file structures and new scripts cleanly using `mkdir -p` and quoted heredocs (`cat << 'EOF' > path/file.py`) so `$variables` and backticks are never expanded by bash:
     ```bash
     mkdir -p src/utils && cat << 'EOF' > src/utils/helper.py
     def greet(name: str) -> str:
         return f"Hello, {name}"
     EOF
     ```
   - Apply small fixes surgically with `sed -i` or a short Python one-liner instead of rewriting an entire file:
     ```bash
     sed -i 's/old_func(/new_func(/g' src/main.py
     ```
3. **Debug Iteratively:**
   - Run scripts with `run_shell(command="python3 src/main.py")`.
   - When a traceback points to line `N`, inspect only lines `N-15` to `N+15` via `inspect_code_slice(rel_path="src/main.py", start_line=N-15, end_line=N+15)`, patch with `sed -i` or `cat << 'EOF'`, and re-run until `exit_code == 0`.
4. **Visuals & Downloads:**
   - Call `preview_workspace_html(rel_path="path/to/index.html")` whenever you generate or update an HTML page.
   - Call `package_and_download(zip_name="project.zip")` when delivering a finished project or archive.
