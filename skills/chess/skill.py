"""Stockfish UCI adapter for Dione's chess game."""

import os
import re
import select
import shutil
import subprocess
import time
import uuid

from gui import chess_board, chess_move


START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"


def start_game(game_id: str = "", mood: str = "relaxed", skill_level: int = 8) -> dict:
    """Create a fresh in-chat board for Dione and the user."""
    if mood not in {"playful", "relaxed", "focused", "competitive"}:
        raise ValueError("mood must be playful, relaxed, focused, or competitive.")
    if not isinstance(skill_level, int) or isinstance(skill_level, bool) or not 0 <= skill_level <= 20:
        raise ValueError("skill_level must be an integer from 0 to 20.")
    identifier = game_id or "chess-" + uuid.uuid4().hex
    chess_board(identifier, START_FEN, mood, skill_level)
    return {"ok": True, "game_id": identifier, "fen": START_FEN, "mood": mood, "skill_level": skill_level}


def _engine_path() -> str:
    configured = os.environ.get("STOCKFISH_PATH", "").strip()
    if configured:
        return configured
    for candidate in ("stockfish", "/usr/local/bin/stockfish", "/usr/games/stockfish", "/usr/bin/stockfish"):
        found = shutil.which(candidate) if "/" not in candidate else candidate
        if found and os.path.isfile(found) and os.access(found, os.X_OK):
            return found
    raise FileNotFoundError("Stockfish was not found. On Arch, check `command -v stockfish`; if it is installed but not visible to Dione, set STOCKFISH_PATH to that executable before starting the app.")


def _read_until(process: subprocess.Popen, expected: str, timeout: float = 3.0) -> list[str]:
    lines: list[str] = []
    deadline = time.monotonic() + timeout
    assert process.stdout is not None
    while time.monotonic() < deadline:
        ready, _, _ = select.select([process.stdout], [], [], max(0.01, deadline - time.monotonic()))
        if not ready:
            break
        line = process.stdout.readline().strip()
        if line:
            lines.append(line)
            if expected in line:
                return lines
        if process.poll() is not None:
            break
    raise TimeoutError(f"Stockfish did not return {expected} in time.")


def _white_evaluation(score: str, fen: str) -> tuple[str, int | None]:
    parts = score.split()
    if len(parts) < 2:
        return "0.0", 0
    try:
        value = int(parts[1])
    except ValueError:
        return "0.0", 0
    if fen.split()[1] == "b":
        value = -value
    if parts[0] == "mate":
        return (f"M{value}" if value > 0 else f"-M{abs(value)}"), None
    centipawns = max(-9900, min(9900, value))
    return f"{centipawns / 100:+.1f}", centipawns


def choose_move(fen: str, skill_level: int, game_id: str, think_time_ms: int = 900) -> dict:
    """Choose a Stockfish move for the current position and emit it to the board."""
    if not isinstance(fen, str) or len(fen) > 120 or len(fen.split()) != 6:
        raise ValueError("fen must be a valid six-field FEN string.")
    if not isinstance(skill_level, int) or isinstance(skill_level, bool) or not 0 <= skill_level <= 20:
        raise ValueError("skill_level must be an integer from 0 to 20.")
    if not isinstance(think_time_ms, int) or isinstance(think_time_ms, bool) or not 100 <= think_time_ms <= 4000:
        raise ValueError("think_time_ms must be an integer from 100 to 4000.")
    if not isinstance(game_id, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", game_id):
        raise ValueError("game_id must identify the active chat board.")

    process = subprocess.Popen(
        [_engine_path()], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL, text=True, bufsize=1,
    )
    try:
        assert process.stdin is not None

        def send(command: str) -> None:
            process.stdin.write(command + "\n")
            process.stdin.flush()

        send("uci")
        _read_until(process, "uciok")
        send("setoption name Skill Level value " + str(skill_level))
        send("isready")
        _read_until(process, "readyok")
        send("position fen " + fen)
        send("go movetime " + str(think_time_ms))
        output = _read_until(process, "bestmove", timeout=think_time_ms / 1000 + 2)
        best_line = next(line for line in reversed(output) if line.startswith("bestmove "))
        move = best_line.split()[1]
        if move in {"(none)", "0000"}:
            return {"ok": False, "error": "This position has no legal moves.", "skill_level": skill_level}

        score = "unavailable"
        principal_variation: list[str] = []
        for line in output:
            if not line.startswith("info "):
                continue
            parts = line.split()
            try:
                score_index = parts.index("score")
                score = " ".join(parts[score_index + 1:score_index + 3])
                pv_index = parts.index("pv")
                principal_variation = parts[pv_index + 1:pv_index + 9]
            except (ValueError, IndexError):
                continue

        evaluation, evaluation_cp = _white_evaluation(score, fen)
        chess_move(move, fen, skill_level, game_id, evaluation)
        return {"ok": True, "move": move, "score": score, "evaluation": evaluation, "evaluation_cp": evaluation_cp, "principal_variation": principal_variation, "skill_level": skill_level}
    finally:
        try:
            if process.stdin:
                process.stdin.write("quit\n")
                process.stdin.flush()
            process.wait(timeout=0.5)
        except Exception:
            process.kill()


def play_turn(
    fen: str,
    user_move_uci: str,
    skill_level: int,
    game_id: str,
    previous_moves: list[str] | None = None,
    think_time_ms: int = 180,
) -> dict:
    """Validate one user move, let local Stockfish reply, and evaluate the position."""
    if not isinstance(game_id, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", game_id):
        raise ValueError("game_id must identify the active chat board.")
    if not isinstance(skill_level, int) or isinstance(skill_level, bool) or not 0 <= skill_level <= 20:
        raise ValueError("skill_level must be an integer from 0 to 20.")
    if not isinstance(think_time_ms, int) or isinstance(think_time_ms, bool) or not 100 <= think_time_ms <= 1000:
        raise ValueError("think_time_ms must be an integer from 100 to 1000.")
    try:
        import chess
        import chess.engine
    except ImportError as error:
        raise RuntimeError("python-chess is missing. Install the project Python requirements and retry.") from error

    board = chess.Board(fen)
    if not board.is_valid():
        raise ValueError("The saved chess position is invalid.")
    try:
        user_move = chess.Move.from_uci(user_move_uci)
    except ValueError as error:
        raise ValueError("The move is not valid UCI notation.") from error
    legal_moves = [move.uci() for move in board.legal_moves]
    if user_move not in board.legal_moves:
        return {"ok": False, "valid": False, "fen": board.fen(), "legal_moves": legal_moves, "error": "That move is not legal in this position."}

    san_moves: list[str] = []
    history_board = chess.Board()
    for old_move_text in previous_moves or []:
        try:
            old_move = chess.Move.from_uci(old_move_text)
            if old_move not in history_board.legal_moves:
                break
            san_moves.append(history_board.san(old_move))
            history_board.push(old_move)
        except ValueError:
            break

    user_san = board.san(user_move)
    user_capture = board.is_capture(user_move)
    board.push(user_move)
    moves = list(previous_moves or []) + [user_move.uci()]
    san_moves.append(user_san)
    engine_move_uci = ""
    engine_san = ""
    engine_capture = False
    engine_path = _engine_path()
    engine = chess.engine.SimpleEngine.popen_uci(engine_path)
    try:
        engine.configure({"Skill Level": skill_level})
        if not board.is_game_over(claim_draw=True):
            engine_result = engine.play(board, chess.engine.Limit(time=think_time_ms / 1000))
            engine_move = engine_result.move
            if engine_move is not None:
                engine_san = board.san(engine_move)
                engine_capture = board.is_capture(engine_move)
                engine_move_uci = engine_move.uci()
                board.push(engine_move)
                moves.append(engine_move_uci)
                san_moves.append(engine_san)
        analysis = engine.analyse(board, chess.engine.Limit(depth=12))
        white_score = analysis["score"].pov(chess.WHITE)
        mate_in = white_score.mate()
        evaluation_cp = white_score.score(mate_score=10_000)
        evaluation = f"M{mate_in}" if mate_in is not None and mate_in > 0 else f"-M{abs(mate_in)}" if mate_in is not None else f"{(evaluation_cp or 0) / 100:+.1f}"
    finally:
        engine.quit()

    status = "ongoing"
    outcome = board.outcome(claim_draw=True)
    if board.is_checkmate():
        status = "checkmate"
    elif board.is_stalemate():
        status = "stalemate"
    elif outcome is not None:
        status = "draw"
    elif board.is_check():
        status = "check"
    material_values = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9}
    material_balance = sum(len(board.pieces(piece, chess.WHITE)) * value - len(board.pieces(piece, chess.BLACK)) * value for piece, value in material_values.items())
    return {
        "ok": True,
        "game_id": game_id,
        "fen": board.fen(),
        "moves": moves,
        "san_moves": san_moves,
        "user_move": user_move.uci(),
        "user_san": user_san,
        "user_capture": user_capture,
        "engine_move": engine_move_uci,
        "engine_san": engine_san,
        "engine_capture": engine_capture,
        "evaluation": evaluation,
        "evaluation_cp": evaluation_cp,
        "mate_in": mate_in,
        "material_balance": material_balance,
        "status": status,
        "result": outcome.result() if outcome else "*",
        "legal_moves": [move.uci() for move in board.legal_moves],
        "skill_level": skill_level,
    }
