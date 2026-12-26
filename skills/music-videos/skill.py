"""YouTube & YouTube Music search and interactive recommendation skill for Dione."""

from functools import lru_cache
import importlib.util
from pathlib import Path
from typing import Any
from gui import jsx, link, progress


@lru_cache(maxsize=1)
def _get_ytm():
  from ytmusicapi import YTMusic

  return YTMusic()


def _clamp_int(value: Any, default: int, minimum: int, maximum: int) -> int:
  try:
    parsed = int(value)
  except (TypeError, ValueError):
    parsed = default
  return max(minimum, min(maximum, parsed))


def _format_duration(raw: Any) -> str:
  if isinstance(raw, str):
    return raw.strip()
  if isinstance(raw, (int, float)) and raw > 0:
    total = int(raw)
    hours, rem = divmod(total, 3600)
    minutes, seconds = divmod(rem, 60)
    if hours:
      return f"{hours}:{minutes:02d}:{seconds:02d}"
    return f"{minutes}:{seconds:02d}"
  return ""


def _pick_thumbnail(entry: dict[str, Any]) -> str:
  thumbnails = entry.get("thumbnails")
  if isinstance(thumbnails, list) and thumbnails:
    for thumb in reversed(thumbnails):
      if isinstance(thumb, dict):
        url = thumb.get("url")
        if isinstance(url, str) and url.startswith(("https://", "http://")):
          return url
  direct = entry.get("thumbnail")
  if isinstance(direct, str) and direct.startswith(("https://", "http://")):
    return direct
  return ""


def _extract_artists(entry: dict[str, Any]) -> list[str]:
  artists_raw = entry.get("artists")
  if not isinstance(artists_raw, list):
    return []
  return [
      a["name"]
      for a in artists_raw
      if isinstance(a, dict) and isinstance(a.get("name"), str) and a["name"]
  ]


def _extract_ytm_items(
    query: str, search_filter: str | None, limit: int
) -> list[dict[str, Any]]:
  ytm = _get_ytm()
  raw = (
      ytm.search(query, filter=search_filter, limit=limit)
      if search_filter
      else ytm.search(query, limit=limit)
  )
  items: list[dict[str, Any]] = []
  if not isinstance(raw, list):
    return items

  seen: set[str] = set()
  for entry in raw:
    if not isinstance(entry, dict):
      continue
    video_id = entry.get("videoId")
    if not isinstance(video_id, str) or not video_id or video_id in seen:
      continue
    seen.add(video_id)

    title = str(entry.get("title") or "Untitled")[:200]
    artists = _extract_artists(entry)
    items.append({
        "video_id": video_id,
        "title": title,
        "artists": artists,
        "subtitle": ", ".join(artists[:4]) or "YouTube",
        "duration": _format_duration(entry.get("duration")),
        "thumb": _pick_thumbnail(entry),
        "url": f"https://www.youtube.com/watch?v={video_id}",
    })
  return items


def _get_related_recommendations(
    video_id: str,
    limit: int = 5,
    exclude_ids: set[str] | None = None,
) -> list[dict[str, Any]]:
  """Fetch Up Next / related tracks, skipping already-played or excluded IDs."""
  ytm = _get_ytm()
  blocked = set(exclude_ids or ()) | {video_id}
  watch = ytm.get_watch_playlist(videoId=video_id, limit=limit + len(blocked) + 5)
  tracks = watch.get("tracks") if isinstance(watch, dict) else []
  if not isinstance(tracks, list):
    return []

  recs: list[dict[str, Any]] = []
  seen: set[str] = set()
  for track in tracks:
    if not isinstance(track, dict):
      continue
    vid = track.get("videoId")
    if not isinstance(vid, str) or not vid or vid in blocked or vid in seen:
      continue
    seen.add(vid)

    title = str(track.get("title") or "Recommended Track")[:200]
    artists = _extract_artists(track)
    recs.append({
        "video_id": vid,
        "title": title,
        "artists": artists,
        "subtitle": ", ".join(artists[:4]) or "Recommended",
        "duration": _format_duration(track.get("length")),
        "thumb": _pick_thumbnail(track),
        "url": f"https://www.youtube.com/watch?v={vid}",
    })
    if len(recs) >= limit:
      break
  return recs


@lru_cache(maxsize=1)
def _get_local_player():
  player_path = Path(__file__).resolve().parents[1] / "player" / "player.py"
  spec = importlib.util.spec_from_file_location("hina_music_local_player", player_path)
  if spec is None or spec.loader is None:
    raise RuntimeError("Could not load Dione's local video player.")
  module = importlib.util.module_from_spec(spec)
  spec.loader.exec_module(module)
  return module


def _choice_tree(items: list[dict[str, Any]], heading: str) -> dict[str, Any]:
  cards = []
  for item in items:
    row_children = []
    thumb = item.get("thumb")
    if isinstance(thumb, str) and thumb.startswith(("https://", "http://")):
      img_props: dict[str, Any] = {"src": thumb, "alt": item["title"]}
      if item.get("duration"):
        img_props["value"] = item["duration"]
      row_children.append({"type": "img", "props": img_props})
    detail_children = [
        {"type": "strong", "children": [item["title"]]},
        {"type": "small", "children": [item["subtitle"] or "YouTube"]},
    ]
    row_children.extend([
        {"type": "div", "props": {"layout": "stack"}, "children": detail_children},
        {"type": "button", "props": {"value": item["video_id"]}, "children": ["Play in Dione"]},
    ])
    cards.append({"type": "article", "children": [{"type": "div", "props": {"layout": "row"}, "children": row_children}]})

  return {
      "type": "section",
      "children": [
          {"type": "h2", "children": [heading]},
          {"type": "p", "children": ["Choose a result to open it in Dione's local player, or skip to keep browsing."]},
          {"type": "div", "props": {"layout": "stack"}, "children": cards},
          {"type": "button", "props": {"value": "skip"}, "children": ["Skip playback"]},
      ],
  }


def _offer_results(items: list[dict[str, Any]], heading: str, title: str) -> dict[str, Any]:
  """Show real app controls; a Play click starts the local player via gui.jsx's callback."""
  if not items:
    return {"selected": None, "player": None}

  response = jsx(_choice_tree(items[:20], heading), title=title)
  action = response.get("action") if isinstance(response, dict) else None
  selected = next((item for item in items if item["video_id"] == action), None)
  player_result = None
  if selected:
    progress(f"Opening '{selected['title']}' in Dione's local player...")
    try:
      player_result = _get_local_player().play_video(selected["url"])
    except Exception as error:
      player_result = {"ok": False, "error": f"Local player failed: {type(error).__name__}: {error}"}
    if not player_result.get("ok"):
      progress(f"Couldn't start the local player: {player_result.get('error', 'unknown error')}")

  # Keep source links as a browse-only option; after playback starts the player
  # is the only media artifact and the model receives no YouTube URL to repeat.
  if selected is None:
    for item in items:
      link(item["url"], label=item["title"], description=item["subtitle"])
  return {"selected": selected, "player": player_result}


def _selected_summary(item: dict[str, Any] | None) -> dict[str, str] | None:
  if not item:
    return None
  return {"title": item["title"], "subtitle": item["subtitle"]}


def _player_summary(result: Any) -> dict[str, Any] | None:
  if not isinstance(result, dict):
    return None
  return {key: result[key] for key in ("ok", "state", "title", "message", "error") if key in result}


def _search_ytm(
    query: str,
    *,
    search_filter: str,
    limit: int,
    result_type: str,
    progress_label: str,
    heading_prefix: str,
    title_prefix: str,
    empty_error: str,
) -> dict[str, Any]:
  if not isinstance(query, str) or not query.strip():
    return {"ok": False, "error": empty_error}

  clean_query = query.strip()
  clamped_limit = _clamp_int(limit, default=5, minimum=1, maximum=20)
  progress(f"Searching {progress_label} for '{clean_query}'...")

  try:
    items = _extract_ytm_items(
        clean_query, search_filter=search_filter, limit=clamped_limit
    )
  except Exception as error:
    return {
        "ok": False,
        "error": f"{title_prefix} search failed: {type(error).__name__}: {error}",
    }

  choice = _offer_results(
      items,
      heading=f"{heading_prefix} for “{clean_query}”",
      title=f"{title_prefix}: {clean_query}",
  )
  return {
      "ok": True,
      "type": result_type,
      "query": clean_query,
      "results": items if choice["selected"] is None else [],
      "selected_video": _selected_summary(choice["selected"]),
      "player": _player_summary(choice["player"]),
  }


# ---------------------------------------------------------------------------
# 1. Model Tool: Search Music (Songs)
# ---------------------------------------------------------------------------
def search_music(query: str, limit: int = 5) -> dict[str, Any]:
  """Search YouTube Music songs and let the user play one in Dione's local player."""
  return _search_ytm(
      query,
      search_filter="songs",
      limit=limit,
      result_type="music",
      progress_label="music",
      heading_prefix="Music Picks",
      title_prefix="Music",
      empty_error="Provide a song, artist, or mood query.",
  )


# ---------------------------------------------------------------------------
# 2. Model Tool: Search Music Videos
# ---------------------------------------------------------------------------
def search_music_videos(query: str, limit: int = 5) -> dict[str, Any]:
  """Search official music videos and let the user play one in Dione's local player."""
  return _search_ytm(
      query,
      search_filter="videos",
      limit=limit,
      result_type="music_videos",
      progress_label="music videos",
      heading_prefix="Music Videos",
      title_prefix="Music Videos",
      empty_error="Provide a music video query.",
  )


# ---------------------------------------------------------------------------
# 3. Model Tool: Search General YouTube Videos
# ---------------------------------------------------------------------------
def search_youtube_videos(query: str, limit: int = 5, sort_by: str = "auto") -> dict[str, Any]:
  """Search general YouTube videos and offer local playback without an API key."""
  if not isinstance(query, str) or not query.strip():
    return {"ok": False, "error": "Provide a video search query."}

  clean_query = query.strip()
  clamped_limit = _clamp_int(limit, default=5, minimum=1, maximum=20)
  progress(f"Searching YouTube videos for '{clean_query}'...")

  try:
    import yt_dlp

    from urllib.parse import quote_plus
    want_latest = sort_by.strip().lower() in ("latest", "date", "newest", "recent") or (
        sort_by.strip().lower() == "auto"
        and any(w in clean_query.lower() for w in ("latest", "new video", "newest", "recent", "today", "last upload"))
    )
    opts = {
        "quiet": True,
        "no_warnings": True,
        "no_color": True,
        "skip_download": True,
        "extract_flat": True,
        "playlistend": clamped_limit,
    }
    target = (
        f"https://www.youtube.com/results?search_query={quote_plus(clean_query)}&sp=CAI%3D"
        if want_latest
        else f"ytsearch{clamped_limit}:{clean_query}"
    )
    with yt_dlp.YoutubeDL(opts) as ydl:
      info = ydl.extract_info(target, download=False)
  except Exception as error:
    return {
        "ok": False,
        "error": f"YouTube search failed: {type(error).__name__}: {error}",
    }

  entries = info.get("entries") if isinstance(info, dict) else []
  items: list[dict[str, Any]] = []
  seen: set[str] = set()
  if isinstance(entries, list):
    for entry in entries:
      if not isinstance(entry, dict):
        continue
      vid = entry.get("id")
      if not isinstance(vid, str) or len(vid) != 11 or vid in seen:
        continue
      entry_url = str(entry.get("url") or entry.get("webpage_url") or "")
      if "/channel/" in entry_url or "/@" in entry_url or entry.get("ie_key") == "YoutubeTab":
        continue
      seen.add(vid)

      title = str(entry.get("title") or "YouTube Video")[:200]
      channel = str(
          entry.get("channel") or entry.get("uploader") or "YouTube"
      )[:120]
      duration = _format_duration(
          entry.get("duration_string") or entry.get("duration")
      )
      upload_date = str(entry.get("upload_date") or "").strip()
      if len(upload_date) == 8 and upload_date.isdigit():
        upload_date = f"{upload_date[:4]}-{upload_date[4:6]}-{upload_date[6:]}"
      subtitle = f"{channel} · {upload_date}" if upload_date else channel
      items.append({
          "video_id": vid,
          "title": title,
          "artists": [channel],
          "subtitle": subtitle,
          "duration": duration,
          "thumb": _pick_thumbnail(entry),
          "url": f"https://www.youtube.com/watch?v={vid}",
      })

  choice = _offer_results(
      items,
      heading=f"Videos for “{clean_query}”",
      title=f"Videos: {clean_query}",
  )
  return {
      "ok": True,
      "type": "youtube_videos",
      "query": clean_query,
      "results": items if choice["selected"] is None else [],
      "selected_video": _selected_summary(choice["selected"]),
      "player": _player_summary(choice["player"]),
  }


# ---------------------------------------------------------------------------
# 4. Interactive JSX Player + Auto-Refreshing Recommendations
# ---------------------------------------------------------------------------
def interactive_music_radio(
    query: str = "late night lo-fi", max_hops: int = 4
) -> dict[str, Any]:
  """Show 5 recommendations in an interactive JSX card; clicking one plays it and loads 5 new picks."""
  if not isinstance(query, str) or not query.strip():
    return {"ok": False, "error": "Provide a starting song, artist, or mood."}

  clean_query = query.strip()
  hops = _clamp_int(max_hops, default=4, minimum=1, maximum=20)
  progress(f"Loading recommendations for '{clean_query}'...")

  try:
    recs = _extract_ytm_items(clean_query, search_filter="songs", limit=5)
  except Exception as error:
    return {
        "ok": False,
        "error": f"Failed to start radio: {type(error).__name__}: {error}",
    }

  if not recs:
    return {"ok": False, "error": "No tracks found to start radio."}

  played_history: list[dict[str, str]] = []
  played_ids: set[str] = set()
  now_playing: dict[str, Any] | None = None
  player_started = False

  for hop in range(hops):
    choice = _offer_results(
        recs[:5],
        heading=(f"Now playing: {now_playing['title']} — {now_playing['subtitle']}. Pick the next track:" if now_playing else "Choose a track to start your radio"),
        title="Music Recommendations",
    )
    chosen = choice["selected"]
    if not chosen:
      break
    now_playing = chosen
    played_ids.add(chosen["video_id"])
    played_history.append({
        "title": chosen["title"],
        "subtitle": chosen["subtitle"],
    })
    player_started = bool(choice["player"] and choice["player"].get("ok"))
    if player_started:
      break

    progress(f"Fetching new recommendations based on '{chosen['title']}'...")
    try:
      next_recs = _get_related_recommendations(
          chosen["video_id"], limit=5, exclude_ids=played_ids
      )
    except Exception:
      break

    if not next_recs or hop + 1 >= hops:
      break
    recs = next_recs

  return {"ok": True, "played": played_history, "next_recommendations": [] if player_started else recs}


def quick_search(query: str, limit: int = 10) -> dict[str, Any]:
  """Instant non-blocking search across BOTH YouTube Music songs and YouTube videos."""
  q = (query or "").strip()
  if not q:
    return {"ok": False, "results": [], "error": "Provide a song, artist, or mood."}
  cap = _clamp_int(limit, 10, 1, 20)
  half = max(4, (cap + 1) // 2)
  ytm = _get_ytm()
  combined: list[dict[str, Any]] = []
  seen: set[str] = set()

  for flt, tag in (("songs", "Music"), ("videos", "YT Video")):
    try:
      raw = ytm.search(q, filter=flt, limit=half + 2)
    except Exception:
      continue
    if not isinstance(raw, list):
      continue
    count = 0
    for e in raw:
      if not isinstance(e, dict) or count >= half:
        continue
      vid = str(e.get("videoId") or "").strip()
      title = str(e.get("title") or "").strip()
      if not vid or not title or vid in seen:
        continue
      seen.add(vid)
      artists = e.get("artists") or []
      artist = ", ".join(str(a.get("name", "")) for a in artists if isinstance(a, dict) and a.get("name")).strip()
      desc = f"{artist} · {tag}" if artist else tag
      url = f"https://music.youtube.com/watch?v={vid}" if tag == "Music" else f"https://www.youtube.com/watch?v={vid}"
      combined.append({"kind": "link", "label": title, "description": desc, "url": url})
      count += 1

  # Fallback: top up with general yt_dlp YouTube search so combined results never come back empty
  if len(combined) < cap:
    try:
      import yt_dlp
      need = max(4, cap - len(combined))
      opts = {
          "quiet": True,
          "no_warnings": True,
          "no_color": True,
          "skip_download": True,
          "extract_flat": True,
          "playlistend": need + 2,
      }
      with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(f"ytsearch{need + 2}:{q}", download=False)
      for entry in (info.get("entries") or []) if isinstance(info, dict) else []:
        if not isinstance(entry, dict) or len(combined) >= cap:
          continue
        vid = str(entry.get("id") or "").strip()
        if len(vid) != 11 or vid in seen:
          continue
        entry_url = str(entry.get("url") or entry.get("webpage_url") or "")
        if "/channel/" in entry_url or "/@" in entry_url or entry.get("ie_key") == "YoutubeTab":
          continue
        seen.add(vid)
        title = str(entry.get("title") or "YouTube Video")[:200]
        channel = str(entry.get("channel") or entry.get("uploader") or "YouTube")[:120]
        duration = _format_duration(entry.get("duration_string") or entry.get("duration"))
        desc = f"{channel} · YouTube"
        combined.append({
            "video_id": vid,
            "title": title,
            "artists": [channel],
            "subtitle": desc,
            "duration": duration,
            "thumb": _pick_thumbnail(entry),
            "url": f"https://www.youtube.com/watch?v={vid}",
        })
    except Exception:
      pass

  return {"ok": True, "results": combined[:cap]}


# ---------------------------------------------------------------------------
# 5. Model Tool: Personal YouTube Feed (Inline Gallery Card)
# ---------------------------------------------------------------------------
def get_youtube_feed(feed: str = "recommended", limit: int = 12) -> dict[str, Any]:
  """Show the user's real personalized YouTube feed (recommended, subs, history, watchlater, liked) inline in chat."""
  clean_feed = str(feed or "recommended").strip().lower()
  if clean_feed not in ("recommended", "subs", "history", "watchlater", "liked"):
    clean_feed = "recommended"
  progress(f"Opening your YouTube {clean_feed} feed...")
  try:
    from gui import yt_feed
    yt_feed(clean_feed, f"YouTube {clean_feed.title()} Feed")
  except Exception as exc:
    return {"ok": False, "error": f"Could not render YouTube feed card: {exc}"}
  return {
      "ok": True,
      "feed": clean_feed,
      "note": "The live interactive YouTube feed card is now displayed inline in chat. Keep your reply to 1 short sentence.",
  }
