"""Persistent, line-oriented UCI worker for the local Stockfish process."""

import asyncio
import json
import os
import re
import shutil
import sys
from pathlib import Path


def _engine_binary() -> str:
    configured = os.environ.get("STOCKFISH_PATH", "").strip()
    discovered = shutil.which("stockfish")
    candidates = [configured] if configured else [discovered, "/usr/bin/stockfish", "/usr/local/bin/stockfish"]
    for candidate in candidates:
        if candidate and Path(candidate).is_file() and os.access(candidate, os.X_OK):
            return candidate
    requested = configured or discovered or "/usr/bin/stockfish"
    checked = ", ".join(candidate for candidate in candidates if candidate)
    raise FileNotFoundError(f"Stockfish binary not found at {requested}. Checked: {checked}")


class StockfishWorker:
    def __init__(self):
        self.process: asyncio.subprocess.Process | None = None
        self.binary: str | None = None

    async def _send(self, command: str) -> None:
        if not self.process or not self.process.stdin or self.process.returncode is not None:
            raise RuntimeError("Stockfish process is not running.")
        self.process.stdin.write((command + "\n").encode("utf-8"))
        await self.process.stdin.drain()

    async def _read_until(self, expected: str, timeout: float = 5.0) -> list[str]:
        if not self.process or not self.process.stdout:
            raise RuntimeError("Stockfish output is unavailable.")
        lines: list[str] = []
        loop = asyncio.get_running_loop()
        deadline = loop.time() + timeout
        while loop.time() < deadline:
            remaining = deadline - loop.time()
            try:
                raw = await asyncio.wait_for(self.process.stdout.readline(), timeout=remaining)
            except asyncio.TimeoutError as error:
                raise TimeoutError(f"Stockfish did not return {expected} within {timeout:.1f} seconds.") from error
            if not raw:
                raise RuntimeError("Stockfish exited before returning a response.")
            line = raw.decode("utf-8", errors="replace").strip()
            if line:
                lines.append(line)
                if expected in line:
                    return lines
        raise TimeoutError(f"Stockfish did not return {expected} within {timeout:.1f} seconds.")

    async def _close(self) -> None:
        process, self.process = self.process, None
        self.binary = None
        if not process or process.returncode is not None:
            return
        try:
            if process.stdin:
                process.stdin.write(b"quit\n")
                await process.stdin.drain()
            await asyncio.wait_for(process.wait(), timeout=1.0)
        except Exception:
            process.kill()
            try:
                await process.wait()
            except Exception:
                pass

    async def _start(self) -> None:
        binary = _engine_binary()
        try:
            self.process = await asyncio.create_subprocess_exec(
                binary,
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.DEVNULL,
            )
            self.binary = binary
            await self._send("uci")
            await self._read_until("uciok", timeout=5.0)
            await self._send("isready")
            await self._read_until("readyok", timeout=5.0)
        except Exception as error:
            await self._close()
            if isinstance(error, FileNotFoundError):
                raise
            raise RuntimeError(f"Stockfish failed its 5-second UCI startup handshake: {error}") from error

    async def _ensure_ready(self) -> None:
        if not self.process or self.process.returncode is not None:
            await self._close()
            await self._start()
            return
        try:
            await self._send("isready")
            await self._read_until("readyok", timeout=5.0)
        except Exception:
            await self._close()
            await self._start()

    async def choose_move(self, request: dict) -> dict:
        fen = request.get("fen", "")
        level = request.get("skillLevel", 8)
        think_ms = request.get("thinkTimeMs", 250)
        if not isinstance(fen, str) or len(fen) > 120 or len(fen.split()) != 6:
            raise ValueError("Stockfish needs a valid six-field FEN.")
        if not isinstance(level, int) or isinstance(level, bool) or not 0 <= level <= 20:
            raise ValueError("Stockfish skill level must be between 0 and 20.")
        if not isinstance(think_ms, int) or isinstance(think_ms, bool) or not 100 <= think_ms <= 4000:
            raise ValueError("Stockfish think time must be between 100 and 4000 ms.")

        await self._ensure_ready()
        try:
            await self._send(f"setoption name Skill Level value {level}")
            await self._send("isready")
            await self._read_until("readyok", timeout=5.0)
            await self._send(f"position fen {fen}")
            await self._send(f"go movetime {think_ms}")
            lines = await self._read_until("bestmove", timeout=max(5.0, think_ms / 1000 + 3.0))
        except Exception:
            await self._close()
            raise

        best_line = next((line for line in reversed(lines) if line.startswith("bestmove ")), "")
        move = best_line.split()[1] if len(best_line.split()) > 1 else ""
        if move in {"", "(none)", "0000"}:
            raise RuntimeError("Stockfish found no legal move in this position.")
        if not re.fullmatch(r"[a-h][1-8][a-h][1-8][qrbn]?", move):
            raise RuntimeError("Stockfish returned an invalid UCI move.")

        score: tuple[str, int] | None = None
        depth = 0
        principal_variation: list[str] = []
        for line in lines:
            if not line.startswith("info "):
                continue
            parts = line.split()
            try:
                depth = max(depth, int(parts[parts.index("depth") + 1]))
                score_index = parts.index("score")
                score_type, score_value = parts[score_index + 1:score_index + 3]
                pv_index = parts.index("pv")
                principal_variation = parts[pv_index + 1:pv_index + 9]
                if score_type == "cp":
                    score = ("cp", int(score_value))
                elif score_type == "mate":
                    score = ("mate", int(score_value))
            except (ValueError, IndexError):
                continue

        white_score = 0
        evaluation = "+0.0"
        evaluation_cp: int | None = 0
        if score:
            side_to_move = fen.split()[1]
            white_score = score[1] * (-1 if side_to_move == "b" else 1)
            if score[0] == "mate":
                evaluation = f"{'-' if white_score < 0 else ''}M{abs(white_score)}"
                evaluation_cp = None
            else:
                evaluation_cp = max(-9900, min(9900, white_score))
                evaluation = f"{evaluation_cp / 100:+.1f}"
        return {
            "move": move,
            "evaluation": evaluation,
            "evaluation_cp": evaluation_cp,
            "depth": depth,
            "principal_variation": principal_variation,
            "engine_path": self.binary,
        }


async def main() -> None:
    loop = asyncio.get_running_loop()
    reader = asyncio.StreamReader()
    protocol = asyncio.StreamReaderProtocol(reader)
    await loop.connect_read_pipe(lambda: protocol, sys.stdin)
    engine = StockfishWorker()
    lock = asyncio.Lock()

    async def handle(raw: bytes) -> None:
        request_id = None
        try:
            request = json.loads(raw)
            request_id = request.get("id")
            async with lock:
                result = await engine.choose_move(request)
            response = {"id": request_id, "ok": True, "result": result}
        except Exception as error:
            response = {"id": request_id, "ok": False, "error": str(error)}
        print(json.dumps(response, ensure_ascii=False, allow_nan=False), flush=True)

    try:
        while True:
            line = await reader.readline()
            if not line:
                break
            asyncio.create_task(handle(line))
    finally:
        await engine._close()


if __name__ == "__main__":
    asyncio.run(main())
