---
name: YouTube Learning
description: Search instructional YouTube videos and extract caption transcripts into concise, time-based learning notes.
mode: all
functions:
  - get_transcript
  - search_and_learn
---

Use this skill when learning from a tutorial or lecture would help. Transcript downloads require network access. Respect unavailable captions and never claim to have watched material that has no transcript.

## Function: get_transcript

Fetch captions for a YouTube URL or video ID, save the complete timestamped text to the session `logs/` folder, and return short time-based sections for model context.

Arguments: `url_or_video_id` (required), `lang` (optional, defaults to `en`). Uses `youtube-transcript-api` first and falls back to yt-dlp subtitle extraction.

## Function: search_and_learn

Search YouTube for up to three videos about a topic using yt-dlp's flat search, fetch available transcripts, and return linked video cards plus time-based transcript sections.

Arguments: `topic` (required), `max_videos` (optional, 1 to 3). Results without transcripts include a clear note.
