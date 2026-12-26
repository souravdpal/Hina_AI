# Dione skills

Add one folder per skill: `skills/<skill-id>/skill.md`. Add `skill.py` when the skill needs executable functions. The chat server discovers folders and builds a JSON-ready registry in memory from their metadata; there is no hand-maintained registry file and no route changes when you add a skill. Each documented Python function is exposed as a separate model tool with required and optional argument schemas generated from its Python signature. Keep the Markdown contract aligned with the Python function. Registered skills and shared tools are available in every chat mode; the `mode` field is metadata, not a tool-access boundary. Chat histories and memories remain mode-scoped.

To test a skill without making a model call, open **Skill Lab** from the chat toolbar or visit `/skills`. It runs a documented function through the same Python bridge, shows its parsed signature and required/optional fields, and pre-fills a JSON template with required arguments. Edit that object, then run it; GUI artifacts stream into the page and the function return value is shown separately. Do not execute `skill.py` directly expecting an in-chat card: direct stdout has no Dione UI listener.

## Markdown-only skill

Put `name`, `description`, and `mode` in the `skill.md` frontmatter. Supported mode values are `rp`, `coding`, `agentic`, `live`, `chess`, and `all`; `mode` can still describe a skill's intended use, but does not prevent Dione from calling it in another mode. The text below the frontmatter becomes the loaded instructions when Dione calls `get_skills` with that skill ID.

## Executable Python skill

Add a paired `skill.py`. In `skill.md`, document each callable function under a heading such as `## Function: fetch_page`, including its arguments, purpose, and return value. Implement the same function in `skill.py` using ordinary Python parameters and return values. Do not add a `main`, JSON parser, stdin/stdout handling, or Node tool registration. The shared bridge validates the skill and function, calls it with keyword arguments, and JSON-encodes the result for the model.

For example, `skills/python-calculator/skill.md` describes `calculate(expression)`, and `skill.py` implements it. Add `fetch_page` or `fetch_code` by documenting each function in the Markdown file and defining it in the paired module; Dione can call multiple functions or skills, inspect each result, and continue the tool loop.

Only add Python files you trust. The bridge runs them as local code with a 10-second limit by default (20 seconds for `player.play_video` startup and up to 300 seconds for YouTube transcript learning), a 100 KB output limit, no shell, and a reduced environment. Function output must be JSON-serializable.

## Stream progress and UI artifacts

Import helpers from the shared `skills/gui.py` module inside any executable skill. They stream immediately to the active chat while the skill is running; the function's normal return value is still sent to the model after it finishes.

```python
from gui import progress, image, video, link, download, output_dir, html

def make_report():
    progress("Collecting the source material")
    link("https://example.com/source", label="Source page")
    image("https://example.com/chart.png", alt="Quarterly chart")
    html("<!doctype html><html><body><h1>Preview</h1></body></html>", title="Report preview")
    report_path = output_dir() / "report.txt"
    report_path.write_text("Report is ready", encoding="utf-8")
    download("report.txt", title="Quarterly report")
    return {"ok": True, "message": "Report is ready"}
```

Available helpers:

- `progress(message)` or `text(message)`: add a live update to the Thinking activity.
- `image(url, alt="", label="")`: show a clickable image preview in chat.
- `video(url, title="", description="")`: embed YouTube or playable MP4/WebM/OGG video.
- `player(url, session_id, title="", description="")`: open a local range-cached video in Dione's custom in-chat player. Configure the absolute cache folder once in Settings → Local video player; Dione receives it automatically. Closing the player removes that video's temporary chunks and manifest. The player controls can save videos persistently under `<cache folder>/downloads/`; this folder is separate from temporary playback cache and has its own manager and remove action.
- `html(document, title="HTML preview", height=420)`: load a complete HTML document in an isolated interactive preview frame (`sandbox="allow-scripts"`, 50 KB max; inline JS buttons, sliders, charts, and scrollers work safely with network and parent access blocked).
- `jsx(tree, title="Dione needs your input")`: render a safe interactive JSX-style tree and wait for the user's action. It returns `{"action": ..., "fields": {...}}` to the Python function, which can use the answer before returning to Dione. The renderer accepts a JSON tree with `type`, optional `props`, and `children`; supported types are `div`, `section`, `article`, `h1`–`h3`, `p`, `span`, `strong`, `em`, `small`, `ul`, `ol`, `li`, `label`, `button`, `input`, `textarea`, and `img`. Supported props are `name`, `value`, `placeholder`, `src`, `alt`, `layout` (`row`, `grid`, or `stack`), `type`, `rows`, `disabled`, and `required`. JavaScript, event-handler source, styles, and arbitrary HTML are not executed.
- `chess_board(game_id, fen, mood, skill_level)`: place an interactive chess board in the current Dione chat.
- `chess_move(uci_move, fen, skill_level, game_id)`: apply Stockfish's UCI move to the matching in-chat board.

The chess skill is globally discoverable and expects the local Stockfish executable on the server's `PATH`, or at `/usr/local/bin/stockfish`, `/usr/bin/stockfish`, or `/usr/games/stockfish`. It uses `python-chess` for backend legality and game-state handling; install `requirements.txt` into the Python environment used by the skill bridge. On Arch, confirm the `yay` Stockfish installation with `command -v stockfish`. If Dione's server cannot see that path, start it with `STOCKFISH_PATH="$(command -v stockfish)" npm run dev`. The Node skill bridge forwards this environment variable to Python.

`skills/question` contains `ask_user(question, choices=None, allow_free_text=True)`. Dione can use it when a meaningful missing detail blocks the next step. It puts one question in an interactive card, waits for the user's answer, returns that answer to the model, and lets Dione continue the same turn.

`skills/vision-ocr` provides `extract_text_from_images(image_ids)` for OCR on images attached to the current chat turn, plus a single-image convenience function. Chat runs OCR once before calling the model and shares the recognized text as untrusted image content. It uses RapidOCR's bundled small detection and recognition models locally; the bridge supplies only allowlisted image attachments, not arbitrary file paths. Install `rapidocr` and its `onnxruntime` CPU inference engine from `requirements.txt` in the Python environment used by the skill bridge.

`skills/tunnel-link` reports the live Cloudflare Quick Tunnel started by `Dione.sh dev --tunnel`, `Dione.sh prod --tunnel`, or an opted-in system service. Tunneling is optional; it verifies the managed process before returning a URL.

`skills/visual-explainer` provides `show_chart(...)` for interactive charts/graphs with built-in type switcher, tooltips, and scroller; `show_html(document, title, height)` for custom interactive HTML/SVG/JS diagrams, buttons, sliders, and demos; and `show_interactive(tree, title)` for safe JSX choices or exercises that return the user's response to Dione. Use these when they help the user understand or interact, not as decoration on routine replies.

The local video player opens immediately, resolves the stream in a background worker, then caches byte ranges as playback requests them. Its Download button saves a persistent copy in a separate `downloads/` subfolder next to the configured cache; closing or cleaning playback cache does not remove these files. The Downloads manager lists and removes saved videos independently. It uses `yt-dlp` with its JavaScript challenge runtime and official EJS components to resolve a combined progressive stream. If YouTube reports a bot/login challenge, it retries with cookies read in-process from an installed Chrome, Chromium, or Brave profile; no cookie file is exported. Video chunks and manifests are never written under the app's `data` directory. It needs `yt-dlp` and a supported JavaScript runtime such as Deno on `PATH`.
- `link(url, label="", description="")`: show a source link card.
- `output_dir()`: return and create the private per-user output folder for the current skill run (`HINA_OUTPUT_DIR`). Save generated files there.
- `download(filename, title="", description="")`: find the exact filename under that output folder and show a downloadable card. The optional title is shown as the card title; the saved filename is used for the downloaded file.
- `terminal_card(...)`, `diff_card(...)`, and `file_tree(...)`: render structured terminal, unified-diff, and ZIP file-tree cards.
- `artifact(kind, url, label="", description="", filename="", mime_type="")`: emit any supported artifact type directly.

Artifact URLs must be HTTP(S) or a same-origin path. Do not write to stdout; the bridge reserves its output stream for the skill result and GUI event protocol.
