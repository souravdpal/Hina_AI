import { NextResponse } from "next/server";
import { generateAIResponse } from "@/lib/ai/brain";
import { getSessionUser } from "@/lib/auth/session";
import { appendConversationMessage, getAgentTaskState, getChessGameState, getConversationMessages, getConversationSession, getPlayerHistoryMap, getRpCharacter, listConversations, saveChessGameState, setAgentTaskState } from "@/lib/ai/memory";
import { getVisionFeedbackProfile, getVisionSearchesForMessage, visionResultsForChat } from "@/lib/ai/vision/store";
import { getSkillRegistry } from "@/lib/ai/skills";
import { choosePersistentStockfishMove } from "@/lib/ai/chess-engine";
import { gameStatus, legalMovesFrom, parseFen, playUci, sanHistory, squareIndex, squareName } from "@/components/chess/chess";
import { isUploadedFileId, resolveUserInputFiles } from "@/lib/files/user-input";

export const maxDuration = 600;

function materialBalance(fen: string) {
  const values: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  return parseFen(fen).board.reduce((balance, piece) => {
    if (!piece || piece.toLowerCase() === "k") return balance;
    const value = values[piece.toLowerCase()] ?? 0;
    return balance + (piece === piece.toUpperCase() ? value : -value);
  }, 0);
}

function moveCaptures(fen: string, move: string) {
  const position = parseFen(fen);
  const from = squareIndex(move.slice(0, 2));
  const to = squareIndex(move.slice(2, 4));
  return Boolean(position.board[to]) || (position.board[from]?.toLowerCase() === "p" && position.ep === squareName(to) && from % 8 !== to % 8);
}

function publicChatError(error: unknown) {
  const detail = error instanceof Error ? error.message : "";
  if (detail.startsWith("Add your API key")) return detail;
  if (detail.startsWith("Add an RP API key")) return detail;
  if (detail.startsWith("Choose a saved RP character") || detail.startsWith("That RP character") || detail.startsWith("This RP conversation")) return detail;
  if (/no_providers_configured/i.test(detail)) {
    return "The model gateway has no upstream provider key configured for this model. Add a provider key in its Keys settings, or choose a model supported by a configured provider.";
  }
  if (/API Error 429|rate[_ -]limit|too many requests/i.test(detail)) {
    return "The model provider is still rate limiting this request after Dione's cooldown retries. Your message is saved; use Regenerate to retry later.";
  }
  if (/timeout|timed out|upstream_failed|routed attempt|provider.*unavailable/i.test(detail)) {
    return "The model provider is temporarily unavailable or timed out. Your message is saved; use Regenerate to retry.";
  }
  if (/context[_ ]length|maximum context|too many tokens|prompt is too long/i.test(detail)) {
    return "This chat context is too long for the selected model. Try a shorter message, switch to a larger-context model, or start a new chat.";
  }
  if (/API Error 5\d\d|internal server error|bad gateway|service unavailable/i.test(detail)) {
    return `The model gateway returned an upstream server error (${detail.slice(0, 120)}). Use Regenerate to retry.`;
  }
  if (detail) {
    console.error("[chat/route] unhandled chat error:", detail);
  }
  return detail
    ? `Unable to generate a response (${detail.replace(/\s+/g, " ").slice(0, 140)}).`
    : "Unable to generate a response right now. Please try again.";
}

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in to view chats." }, { status: 401 });
  const playerHistory = getPlayerHistoryMap(user.id);
  const visionProfile = getVisionFeedbackProfile(user.id);
  const conversations = listConversations(user.id).map((conversation) => {
    const chessState = getChessGameState(user.id, conversation.id);
    const rpCharacter = conversation.rp_character_id ? getRpCharacter(user.id, conversation.rp_character_id) : undefined;
    return {
      id: conversation.id,
      title: conversation.title,
      mode: conversation.mode,
      modeIsolated: conversation.mode_isolated === 1,
      ...(conversation.rp_character_id ? { rpCharacterId: conversation.rp_character_id } : {}),
      ...(rpCharacter ? { rpCharacterName: rpCharacter.name, rpCharacterImageUrl: rpCharacter.imageUrl } : {}),
      taskState: getAgentTaskState(user.id, conversation.id),
      updatedAt: conversation.updated_at,
      chessState: chessState ? { kind: "chess_board" as const, ...chessState } : undefined,
      messages: getConversationMessages(user.id, conversation.id).map((message) => {
        const searches = getVisionSearchesForMessage(user.id, conversation.id, message.id).map((searchSession) =>
          visionResultsForChat(searchSession, visionProfile.savedIds)
        );
        const skillArtifacts = message.artifacts?.map((artifact) => {
          if (artifact.kind !== "player" || !artifact.sourceUrl) return artifact;
          const saved = playerHistory.get(artifact.sourceUrl);
          if (!saved) return artifact;
          return {
            ...artifact,
            ...(saved.title && saved.title !== "Video" ? { label: saved.title } : {}),
            ...(saved.quality ? { quality: saved.quality } : {}),
            ...(saved.resumeTime > 0 ? { resumeTime: saved.resumeTime } : {}),
            ...(saved.duration > 0 ? { duration: saved.duration } : {}),
          };
        });
        return {
          id: `${message.role}-${message.id}`,
          role: message.role,
          content: message.content,
          timestamp: new Date(`${message.created_at}Z`).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          ...(searches.length ? { searches } : {}),
          ...(skillArtifacts?.length ? { skillArtifacts } : {}),
        };
      }),
    };
  });
  return NextResponse.json({ conversations, skills: await getSkillRegistry() });
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON." },
      { status: 400 }
    );
  }

  if (typeof body !== "object" || body === null || !("query" in body) || typeof body.query !== "string") {
    const actionBody = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
    if (!["chess_move", "chess_summary", "chess_state"].includes(String(actionBody.action))) {
      return NextResponse.json({ error: "A message is required." }, { status: 400 });
    }
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Please sign in to use chess." }, { status: 401 });
    const conversationId = typeof actionBody.conversationId === "string" ? actionBody.conversationId : "";
    if (!/^[\w-]{1,100}$/.test(conversationId)) return NextResponse.json({ error: "A valid conversation is required." }, { status: 400 });
    const session = getConversationSession(user.id, conversationId);
    if (!session || session.mode_isolated !== 1) return NextResponse.json({ error: "Chess game session was not found." }, { status: 404 });

    if (actionBody.action === "chess_summary") {
      const summary = typeof actionBody.summary === "string" ? actionBody.summary.trim().slice(0, 1500) : "";
      if (!summary) return NextResponse.json({ error: "A short game summary is required." }, { status: 400 });
      const title = typeof actionBody.title === "string" ? actionBody.title.slice(0, 160) : "Chess game";
      appendConversationMessage({ userId: user.id, sessionId: conversationId, role: "assistant", content: summary, title, mode: session.mode });
      const current = getChessGameState(user.id, conversationId);
      if (current) saveChessGameState(user.id, conversationId, { ...current, active: false, status: "stopped", summary });
      return NextResponse.json({ ok: true });
    }

    if (actionBody.action === "chess_state") {
      const current = getChessGameState(user.id, conversationId);
      const gameId = typeof actionBody.gameId === "string" ? actionBody.gameId : "";
      const mood = typeof actionBody.mood === "string" ? actionBody.mood : "";
      const skillLevel = typeof actionBody.skillLevel === "number" ? actionBody.skillLevel : -1;
      if (!current || !current.active || current.gameId !== gameId || !["playful", "relaxed", "focused", "competitive"].includes(mood) || !Number.isInteger(skillLevel) || skillLevel < 0 || skillLevel > 20) {
        return NextResponse.json({ error: "The active chess settings could not be saved." }, { status: 400 });
      }
      saveChessGameState(user.id, conversationId, { ...current, mood, skillLevel });
      return NextResponse.json({ ok: true });
    }

    const gameId = typeof actionBody.gameId === "string" ? actionBody.gameId : "";
    const moveUci = typeof actionBody.moveUci === "string" ? actionBody.moveUci : "";
    const current = getChessGameState(user.id, conversationId);
    const fallbackFen = typeof actionBody.fen === "string" ? actionBody.fen : "";
    const fen = current?.gameId === gameId ? current.fen : fallbackFen;
    const previousMoves = current?.gameId === gameId ? current.moves : Array.isArray(actionBody.moves) ? actionBody.moves.filter((move): move is string => typeof move === "string" && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move)).slice(-300) : [];
    const requestedLevel = typeof actionBody.skillLevel === "number" ? actionBody.skillLevel : undefined;
    const skillLevel = requestedLevel ?? (current?.gameId === gameId ? current.skillLevel : 8);
    const requestedMood = typeof actionBody.mood === "string" ? actionBody.mood : undefined;
    const mood = requestedMood ?? (current?.gameId === gameId ? current.mood : "relaxed");
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(gameId) || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(moveUci) || fen.length > 120 || fen.split(" ").length !== 6 || !Number.isInteger(skillLevel) || skillLevel < 0 || skillLevel > 20 || !["playful", "relaxed", "focused", "competitive"].includes(mood) || current?.active === false || (current && current.gameId !== gameId) || ["checkmate", "stalemate", "draw", "finished"].includes((current?.status || "").toLowerCase())) {
      return NextResponse.json({ error: "The chess position or move is invalid, or the game has ended." }, { status: 400 });
    }
    let afterUserMove: string;
    try {
      afterUserMove = playUci(fen, moveUci);
    } catch {
      const from = squareIndex(moveUci.slice(0, 2));
      const position = parseFen(fen);
      const isPawn = position.board[from]?.toLowerCase() === "p";
      const legalMoves = legalMovesFrom(fen, from).flatMap((to) => {
        const base = `${moveUci.slice(0, 2)}${squareName(to)}`;
        return isPawn && (to < 8 || to >= 56) ? ["q", "r", "b", "n"].map((piece) => base + piece) : [base];
      });
      return NextResponse.json({ valid: false, error: "That move is not legal in this position.", fen, legal_moves: legalMoves }, { status: 400 });
    }

    try {
      const statusAfterUser = gameStatus(afterUserMove);
      let engineMove = "";
      let finalFen = afterUserMove;
      let evaluation = current?.evaluation || "+0.0";
      let evaluationCp: number | null = null;
      let engineCapture = false;
      if (statusAfterUser !== "Checkmate" && !statusAfterUser.startsWith("Draw")) {
        const engine = await choosePersistentStockfishMove({ fen: afterUserMove, skillLevel, thinkTimeMs: 300 });
        engineMove = engine.move;
        engineCapture = moveCaptures(afterUserMove, engineMove);
        finalFen = playUci(afterUserMove, engineMove);
        evaluation = engine.evaluation;
        evaluationCp = engine.evaluation_cp;
      }
      const moves = [...previousMoves, moveUci, ...(engineMove ? [engineMove] : [])];
      const finalStatus = gameStatus(finalFen);
      const rawStatus = finalStatus === "Checkmate" ? "checkmate" : finalStatus.startsWith("Draw") ? "draw" : finalStatus === "Check" ? "check" : "ongoing";
      const latestState = getChessGameState(user.id, conversationId);
      if (current && (!latestState?.active || latestState.gameId !== gameId)) return NextResponse.json({ error: "This game ended before Stockfish finished." }, { status: 409 });
      const state = {
        gameId,
        fen: finalFen,
        moves,
        mood,
        skillLevel,
        evaluation,
        active: true,
        status: rawStatus,
      };
      saveChessGameState(user.id, conversationId, state);
      return NextResponse.json({
        ok: true,
        game_id: gameId,
        fen: finalFen,
        moves,
        san_moves: sanHistory(moves),
        user_move: moveUci,
        engine_move: engineMove,
        move: engineMove,
        user_capture: moveCaptures(fen, moveUci),
        engine_capture: engineCapture,
        evaluation,
        evaluation_cp: evaluationCp,
        material_balance: materialBalance(finalFen),
        status: rawStatus,
        skill_level: skillLevel,
      });
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "Stockfish could not respond." }, { status: 503 });
    }
  }

  const requestBody = body as Record<string, unknown>;

  const query = (requestBody.query as string).trim();
  if (!query) {
    return NextResponse.json(
      { error: "A message is required." },
      { status: 400 }
    );
  }
  if (query.length > 4000) {
    return NextResponse.json(
      { error: "Messages must be 4,000 characters or fewer." },
      { status: 413 }
    );
  }

 const conversationId = typeof requestBody.conversationId === "string"
    ? requestBody.conversationId
    : "";
  if (!/^[\w-]{1,100}$/.test(conversationId)) {
    return NextResponse.json({ error: "A valid conversation is required." }, { status: 400 });
  }
  const title = typeof requestBody.title === "string" ? requestBody.title.slice(0, 160) : "New conversation";
  const modes = ["rp", "coding", "agentic", "live", "chess"] as const;
  const mode = typeof requestBody.mode === "string" ? requestBody.mode : "coding";
  const rpCharacterId = typeof requestBody.rpCharacterId === "string" ? requestBody.rpCharacterId : undefined;
  if (mode === "rp" && (!rpCharacterId || !/^[\w-]{1,100}$/.test(rpCharacterId))) return NextResponse.json({ error: "Choose a saved RP character before chatting." }, { status: 400 });
  if (!modes.includes(mode as (typeof modes)[number])) return NextResponse.json({ error: "Choose a valid chat mode." }, { status: 400 });
  const regenerate = requestBody.regenerate === true;
  const allowCrossModeContext = requestBody.allowCrossModeContext !== false;
  const silentPrompt = requestBody.silentPrompt === true;
  const modelContext = typeof requestBody.modelContext === "string" ? requestBody.modelContext.slice(0, 5000) : "";

  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in to chat." }, { status: 401 });
  const requestedFileIds = Array.isArray(requestBody.uploadedFileIds) ? requestBody.uploadedFileIds : [];
  if (requestedFileIds.length > 10 || requestedFileIds.some((id) => !isUploadedFileId(id))) {
    return NextResponse.json({ error: "One or more attached file references are invalid." }, { status: 400 });
  }
  const uploadedFiles = await resolveUserInputFiles(user.id, requestedFileIds as string[]);
  if (!regenerate && uploadedFiles.length !== new Set(requestedFileIds as string[]).size) {
    return NextResponse.json({ error: "An attached file is missing or no longer available." }, { status: 400 });
  }
  const session = getConversationSession(user.id, conversationId);
  if (session && (session.mode !== mode || session.mode_isolated !== 1)) {
    return NextResponse.json({ error: "This conversation is read-only because it predates mode isolation. Start a new chat in this mode to keep context separate." }, { status: 409 });
  }

  try {
    const encoder = new TextEncoder();
    let cancelled = false;
    const generationController = new AbortController();
    const pausedMessage = "Dione paused before confirming this task was complete. Your workspace and command logs are saved. Choose Continue to resume from the current files.";
    const recordInterrupted = (detail: string) => {
      try {
        setAgentTaskState(user.id, conversationId, "interrupted", detail.slice(0, 500));
        const messages = getConversationMessages(user.id, conversationId);
        const latest = messages[messages.length - 1];
        if (latest?.role !== "assistant" || !latest.content.startsWith("Dione paused before confirming")) {
          appendConversationMessage({ userId: user.id, sessionId: conversationId, role: "assistant", content: pausedMessage, title, mode });
        }
      } catch { /* A request can stop before its first user message is saved. */ }
    };
    const abortGeneration = () => generationController.abort(request.signal.reason);
    if (request.signal.aborted) abortGeneration();
    else request.signal.addEventListener("abort", abortGeneration, { once: true });
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const heartbeat = setInterval(() => {
          try {
            const current = getAgentTaskState(user.id, conversationId);
            if (current && (current.status === "running" || current.status === "working")) {
              setAgentTaskState(user.id, conversationId, current.status, current.detail ?? "Dione is working");
            }
          } catch { /* A transient database issue should not stop the response stream. */ }
        }, 15_000);
        heartbeat.unref?.();
        const send = (event: unknown) => {
          if (event && typeof event === "object" && "type" in event && event.type === "tool_start") {
            try { setAgentTaskState(user.id, conversationId, "working", "Dione is using tools"); } catch { /* The user message may not be stored yet. */ }
          }
          if (event && typeof event === "object" && "type" in event && event.type === "skill_artifact" && "artifact" in event) {
            const artifact = event.artifact as Record<string, unknown>;
            if (artifact.kind === "chess_board" && typeof artifact.gameId === "string" && typeof artifact.fen === "string") {
              saveChessGameState(user.id, conversationId, {
                gameId: artifact.gameId,
                fen: artifact.fen,
                moves: [],
                mood: typeof artifact.mood === "string" ? artifact.mood : "relaxed",
                skillLevel: typeof artifact.skillLevel === "number" ? artifact.skillLevel : 8,
                active: true,
                status: "ongoing",
              });
            }
          }
          if (!cancelled && !generationController.signal.aborted) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        };
        void generateAIResponse({ query, conversationId, title, mode, regenerate, allowCrossModeContext, silentPrompt, modelContext, uploadedFiles, rpCharacterId, signal: generationController.signal, onEvent: send })
          .then((response) => {
            const taskState = getAgentTaskState(user.id, conversationId);
            if (taskState?.status === "working") {
              setAgentTaskState(user.id, conversationId, "interrupted", "Dione returned without marking the tool task complete.");
              send({ type: "task_state", status: "interrupted", detail: "Dione returned without marking the tool task complete." });
            } else if (taskState?.status !== "completed") {
              setAgentTaskState(user.id, conversationId, "completed", "Response finished.");
              send({ type: "task_state", status: "completed", detail: "Response finished." });
            }
            send({ type: "done", response });
          })
          .catch((error) => {
            if (generationController.signal.aborted) return;
            recordInterrupted(error instanceof Error ? error.message : "Generation stopped before completion.");
            send({ type: "task_state", status: "interrupted", detail: "Workspace and command logs are saved. Continue to resume." });
            send({ type: "error", error: publicChatError(error) });
            console.error("Chat response generation failed.", error);
          })
          .finally(() => {
            clearInterval(heartbeat);
            if (!cancelled) controller.close();
            request.signal.removeEventListener("abort", abortGeneration);
          });
      },
      cancel() {
        cancelled = true;
        recordInterrupted("The response stream was stopped before Dione marked the task complete.");
        generationController.abort(new Error("The client stopped generation."));
        request.signal.removeEventListener("abort", abortGeneration);
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") {
      return NextResponse.json({ error: "Please sign in to chat." }, { status: 401 });
    }

    if (error instanceof Error && (error.message.startsWith("Add your API key") || error.message.startsWith("Add an RP API key") || error.message.startsWith("Choose a saved RP character") || error.message.startsWith("That RP character") || error.message.startsWith("This RP conversation"))) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    console.error("Chat response generation failed.", error);
    return NextResponse.json(
      { error: publicChatError(error) },
      { status: 500 }
    );
  }
}
