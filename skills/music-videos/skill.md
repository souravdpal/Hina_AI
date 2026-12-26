---
name: YouTube & YouTube Music
description: Proactively search YouTube for tutorials, courses, coding guides, explainers, reviews, talks, songs, and music videos (showing real interactive cards), or launch a YouTube Music radio in Dione's chat.
mode: all
---

Search results appear as interactive cards in Dione's chat. Choosing **Play in Dione** starts the selected result through the same local cached player used by `player.play_video`; the choice card collapses and no YouTube source links or follow-up recommendations are emitted for that playback. Choose **Skip playback** to browse the result links instead. The returned dictionaries tell Dione what was selected and whether playback started, without passing YouTube URLs back after a selection. This skill can also be run from the Skills Playground without making a model call.

## Function: search_music
Search YouTube Music for songs matching a query, show thumbnail cards with working local-player buttons, and return the matching track details.

Arguments:
- `query` (string, required): song, artist, or mood to search.
- `limit` (integer, optional): maximum results, from 1 to 20. Defaults to `5`.

Returns: JSON-compatible object with `ok`, `type` (`"music"`), `query`, `results`, `selected_video`, and `player` startup status, or `error` on failure.

## Function: search_music_videos
Search YouTube Music for official music videos, show thumbnail cards with working local-player buttons, and return the matching video details.

Arguments:
- `query` (string, required): music video, song, or artist to search.
- `limit` (integer, optional): maximum results, from 1 to 20. Defaults to `5`.

Returns: JSON-compatible object with `ok`, `type` (`"music_videos"`), `query`, `results`, `selected_video`, and `player` startup status, or `error` on failure.

## Function: search_youtube_videos
Search general YouTube videos without an API key, show thumbnail cards with working local-player buttons, and return the matching videos.

Arguments:
- `query` (string, required): video search query.
- `limit` (integer, optional): maximum results, from 1 to 20. Defaults to `5`.

Returns: JSON-compatible object with `ok`, `type` (`"youtube_videos"`), `query`, `results`, `selected_video`, and `player` startup status, or `error` on failure.

## Function: interactive_music_radio
Start an interactive recommendation card with up to 5 song picks. Selecting a track opens it in Dione's local player and ends the recommendation card; skipping playback keeps the remaining suggestions available.

Arguments:
- `query` (string, optional): starting song, artist, or mood. Defaults to `late night lo-fi`.
- `max_hops` (integer, optional): maximum number of track selections before ending the session, from 1 to 20. Defaults to `4`.

Returns: JSON-compatible object with `ok`, `played` (array of played tracks with `video_id`, `title`, `subtitle`, and `url`), and `next_recommendations` (array of the latest unplayed track suggestions), or `error` on failure.

- `quick_search(query, limit=10)`: Instant non-blocking YouTube Music search returning link tracks without opening a blocking choice card.


## Function: quick_search
Instant non-blocking YouTube Music song search for inline TrackListCard refresh without opening a choice card.

Arguments:
- `query` (string, required): song, artist, or mood to search.
- `limit` (integer, optional): maximum results, from 1 to 20. Defaults to `10`.

Returns: JSON-compatible object with `ok` and `results` list of link tracks.


## Function: get_youtube_feed
Show the user's personal YouTube feed inline in chat as a clickable thumbnail gallery (with full player, comments, transcript, and Up Next). Use whenever the user asks for "my feed", "yt feed", "my recommendations", "my subscriptions", "watch history", "watch later", or "liked videos".

Parameters:
- `feed` (string, optional): One of `"recommended"` (default / For You), `"subs"`, `"history"`, `"watchlater"`, or `"liked"`.
- `limit` (integer, optional): Number of videos to show initially (default `12`).
