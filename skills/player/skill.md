---
name: Local Video Player
description: Play YouTube videos in Dione's in-chat player with a local disk cache configured in Settings.
mode: all
---

When the user asks to play a video, call `play_video` with its URL. The cache folder is configured once in Settings → Local video player and is supplied automatically. Never ask the user to send the folder path in chat. If no folder is configured, tell the user to set the absolute cache folder in that Settings section.

The player opens in chat immediately while `yt-dlp` resolves the stream in the background. It shows preparation progress and starts playback as soon as the stream and first cache chunk are ready. Its local HTTP range proxy writes only requested media chunks and a cache manifest under the configured directory; it never writes media into the app's `data` directory. Closing the player removes that video's temporary cache. Persistent downloads are stored separately in `<configured cache folder>/downloads/` and survive closing the player. The player controls have a Download button and a Downloads manager with individual remove actions. Do not repeat the original YouTube URL in your reply. If the function result says `state: preparing`, say the player is preparing and will start when ready; do not claim playback has already started.

The local player uses `yt-dlp` with its JavaScript challenge runtime and official EJS components enabled. If YouTube reports a bot, login, or challenge block, retry with cookies extracted in-process from an installed Chrome, Chromium, or Brave profile. Do not export cookies to a file, show them to the model, or send them anywhere except YouTube. If playback still fails, report the returned error accurately. Never substitute a YouTube iframe or claim that playback started.

## Function: play_video
Open a YouTube video in the in-chat player and cache requested byte chunks in the absolute folder configured in Settings.

Arguments:
- `url` (string): YouTube video URL.

Returns immediately with `state: preparing`, a player session id, title, and local stream URL. The player updates its title and starts automatically when extraction finishes. If no path is configured, returns a Settings hint; do not ask for a path in chat.

## Function: stop_player
Stop an active in-chat playback session and delete its cached chunks and manifest.

Arguments:
- `session_id` (string): Session id returned by `play_video`.

Returns: JSON-compatible cleanup status.

## Function: start_download
Start a persistent local download of a YouTube video using the configured player quality and storage folder.

Arguments:
- `url` (string): YouTube video URL.
- `quality` (string, optional): best, 2160p, 1440p, 1080p, 720p, 480p, 360p, 240p, or 144p.

Returns immediately with a download job id. The video is saved under the cache folder's separate `downloads/` subfolder and is not removed when playback cache is cleaned.

## Function: list_downloads
List persistent video downloads and active downloads from the configured `downloads/` folder.

Arguments: none.

Returns video filenames, sizes, modification times, and active job states.

## Function: remove_download
Delete one saved video from the configured `downloads/` folder.

Arguments:
- `filename` (string): exact filename returned by `list_downloads`.

Returns removal status. This never deletes playback cache or any other file.

## Function: search_downloads
Search saved songs and videos inside the configured `downloads/` folder by title or keyword. Use this whenever the user asks what they have downloaded or asks to play a song from their downloads.

Arguments:
- `query` (string, optional): keyword(s) to match against downloaded titles and filenames. Omit or pass empty string to list recent downloads.

Returns matching tracks with `filename`, clean `title`, `size`, and `modified`.

## Function: play_download
Play an already-downloaded song or video offline right inside Dione's chat without hitting YouTube.

Arguments:
- `filename` (string): exact filename returned by `search_downloads` or `list_downloads`.

Returns playback status and opens an inline offline player in chat.
