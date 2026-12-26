---
name: Stockfish Chess
description: Choose and explain legal chess moves using a local Stockfish engine during an active Dione chess game.
mode: all
---

Use this skill when the user is playing chess with Dione in chat. On `[HINA CHESS START]`, call `start_game` with the exact `game_id`, mood, and strength from the prompt. It emits an interactive board into the pinned chess workspace. Routine moves are handled by the app's persistent local Stockfish worker through the existing chat route; do not call an engine skill or generate a chat reply for each move. Dione only reacts to a notable position or when the user sends a message. Use `choose_move` only for explicit chess analysis outside the normal move loop.

Strength uses Stockfish's 0–20 Skill Level option. Preserve the level requested by the active game. Do not invent a move if the engine is unavailable or returns no legal move; report the setup error.

## Function: start_game
Create a new standard game and place the interactive board in the active Dione chat.

Arguments:
- `game_id`: unique id supplied in the start-game prompt.
- `mood`: `playful`, `relaxed`, `focused`, or `competitive`.
- `skill_level`: Stockfish strength from 0 to 20.

Returns: JSON-compatible game id, starting FEN, mood, and strength.

## Function: choose_move
Ask the local Stockfish engine for one move from the supplied current position. The tool emits the move to the active board and returns its UCI move, score, and principal variation for Dione to inspect.

Arguments:
- `fen`: current six-field FEN string, after the user's latest move.
- `game_id`: active game's id, used to update the matching board in chat.
- `skill_level`: Stockfish strength from 0 to 20.
- `think_time_ms`: optional engine time in milliseconds, from 100 to 4000; defaults to 900.

Returns: JSON-compatible object containing `ok`, `move`, `score`, `principal_variation`, and `skill_level`.

## Function: play_turn
Validate one legal user move, make Stockfish's local reply, and return the updated position and evaluation without an LLM call.

Arguments:
- `fen`: current six-field FEN before the user's move.
- `user_move_uci`: the user's move in UCI notation, such as `e2e4`.
- `game_id`: active game's id.
- `skill_level`: Stockfish strength from 0 to 20.
- `previous_moves`: optional UCI move list used to rebuild SAN history.
- `think_time_ms`: optional local engine time from 100 to 1000; defaults to 180.

Returns: JSON-compatible game state with both moves, updated FEN, SAN history, material balance, game status, legal moves, and a White-perspective Stockfish evaluation.
