import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import path from "node:path";

type EngineMove = {
  move: string;
  evaluation: string;
  evaluation_cp: number | null;
  depth: number;
  principal_variation: string[];
  engine_path?: string;
};

type PendingRequest = {
  resolve: (result: EngineMove) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
};

type PersistentWorker = {
  child: ChildProcessWithoutNullStreams;
  nextId: number;
  pending: Map<number, PendingRequest>;
  stderr: string;
};

type ChessEngineGlobal = typeof globalThis & {
  hinaStockfishWorker?: PersistentWorker;
  hinaStockfishCleanupRegistered?: boolean;
};

const engineGlobal = globalThis as ChessEngineGlobal;

function rejectPending(worker: PersistentWorker, error: Error) {
  for (const pending of worker.pending.values()) {
    clearTimeout(pending.timeout);
    pending.reject(error);
  }
  worker.pending.clear();
}

function getWorker(): PersistentWorker {
  if (engineGlobal.hinaStockfishWorker && engineGlobal.hinaStockfishWorker.child.exitCode === null && !engineGlobal.hinaStockfishWorker.child.killed) {
    return engineGlobal.hinaStockfishWorker;
  }

  const workerPath = path.join(process.cwd(), "skills", "chess", "engine_worker.py");
  const child = spawn(process.env.PYTHON_EXECUTABLE || "python3", [workerPath], {
    cwd: process.cwd(),
    env: {
      NODE_ENV: process.env.NODE_ENV,
      PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
      PYTHONIOENCODING: "utf-8",
      PYTHONUNBUFFERED: "1",
      ...(process.env.STOCKFISH_PATH ? { STOCKFISH_PATH: process.env.STOCKFISH_PATH } : {}),
    },
    stdio: "pipe",
    shell: false,
  });
  const worker: PersistentWorker = { child, nextId: 1, pending: new Map(), stderr: "" };
  engineGlobal.hinaStockfishWorker = worker;

  const lines = createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    try {
      const response = JSON.parse(line) as { id?: number; ok?: boolean; result?: EngineMove; error?: string };
      if (typeof response.id !== "number") return;
      const pending = worker.pending.get(response.id);
      if (!pending) return;
      worker.pending.delete(response.id);
      clearTimeout(pending.timeout);
      if (response.ok && response.result) pending.resolve(response.result);
      else pending.reject(new Error(response.error || "Stockfish could not choose a move."));
    } catch {
      // Ignore a malformed worker line; the request timeout reports the failure.
    }
  });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => { worker.stderr = (worker.stderr + chunk).slice(-4000); });
  child.on("error", (error) => {
    if (engineGlobal.hinaStockfishWorker === worker) engineGlobal.hinaStockfishWorker = undefined;
    rejectPending(worker, new Error(`Could not start the persistent Stockfish worker: ${error.message}`));
  });
  child.on("exit", (code, signal) => {
    if (engineGlobal.hinaStockfishWorker === worker) engineGlobal.hinaStockfishWorker = undefined;
    const detail = worker.stderr.trim();
    rejectPending(worker, new Error(`The persistent Stockfish worker exited${signal ? ` (${signal})` : ` with code ${code}`}.${detail ? ` ${detail}` : ""}`));
  });
  if (!engineGlobal.hinaStockfishCleanupRegistered) {
    engineGlobal.hinaStockfishCleanupRegistered = true;
    process.once("exit", () => {
      const activeWorker = engineGlobal.hinaStockfishWorker;
      activeWorker?.child.kill();
    });
  }
  return worker;
}

export function choosePersistentStockfishMove(input: { fen: string; skillLevel: number; thinkTimeMs?: number }): Promise<EngineMove> {
  const worker = getWorker();
  const id = worker.nextId++;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      if (!worker.pending.has(id)) return;
      worker.pending.delete(id);
      const error = new Error("Stockfish did not answer before the move timeout. Retry to restart the engine if needed.");
      reject(error);
      worker.child.kill();
    }, 15_000);
    timeout.unref();
    worker.pending.set(id, { resolve, reject, timeout });
    worker.child.stdin.write(`${JSON.stringify({ id, ...input })}\n`, (error) => {
      if (!error) return;
      const pending = worker.pending.get(id);
      if (!pending) return;
      worker.pending.delete(id);
      clearTimeout(pending.timeout);
      reject(new Error(`Could not send a position to Stockfish: ${error.message}`));
    });
  });
}
