"use client";

import type { ReactNode } from "react";
import { useEffect, useRef } from "react";
import { Sparkles } from "lucide-react";
import type { Message, SkillGuiArtifact } from "@/interface/chat";
import { RichMessageContent } from "@/components/chat/RichMessageContent";
import { ChessBoard } from "./ChessBoard";

type ChessRoomProps = {
  board?: SkillGuiArtifact;
  messages: Message[];
  busy: boolean;
  suggestions: string[];
  onMove: (artifact: SkillGuiArtifact, fen: string, move: string, mood: string, level: number) => void;
  onSettingsChange: (artifact: SkillGuiArtifact, mood: string, level: number) => void;
  onNewGame: () => void;
  onStopGame: () => void;
  onResign: () => void;
  onRetryEngine: (artifact: SkillGuiArtifact) => void;
  playerName: string;
  composer: ReactNode;
  onSuggestion: (text: string) => void;
};

export function ChessRoom({ board, messages, busy, suggestions, onMove, onSettingsChange, onNewGame, onStopGame, onResign, onRetryEngine, playerName, composer, onSuggestion }: ChessRoomProps) {
  const transcriptRef = useRef<HTMLDivElement>(null);
  const visibleMessages = messages.filter((message) => {
    if (message.internal) return false;
    if (message.hideInChessRoom) return false;
    if (message.role !== "user") return true;
    return message.content !== "Let's play chess." && !/^I played [a-h][1-8][–-][a-h][1-8](?:=[QRBN])?\./i.test(message.content);
  });
  const lastMessage = visibleMessages[visibleMessages.length - 1];

  useEffect(() => {
    transcriptRef.current?.scrollTo({ top: transcriptRef.current.scrollHeight, behavior: "smooth" });
  }, [lastMessage?.id, lastMessage?.content]);

  return (
    <div className="chess-room-enter grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(300px,58dvh)_minmax(0,1fr)] gap-2 overflow-hidden p-2 sm:gap-3 sm:p-3 lg:grid-cols-[minmax(0,1.75fr)_minmax(300px,1fr)] lg:grid-rows-1">
      {board ? <ChessBoard artifact={board} onMove={onMove} onSettingsChange={onSettingsChange} onNewGame={onNewGame} onStopGame={onStopGame} onResign={onResign} onRetryEngine={board.pendingUserMove ? () => onRetryEngine(board) : undefined} playerName={playerName} busy={busy} /> : <section className="flex min-h-0 flex-col items-center justify-center rounded-2xl border border-zinc-200 bg-[#111821] p-6 text-center text-zinc-100 dark:border-zinc-700/80">
        <span className="mb-3 grid h-11 w-11 place-items-center rounded-xl bg-violet-500/15 text-violet-300"><Sparkles className="h-5 w-5" /></span>
        <h2 className="text-sm font-semibold">The board needs a fresh start</h2>
        <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-zinc-400">This browser session doesn’t have the live board state. Start another game and I’ll keep the board here while we play.</p>
        <button type="button" onClick={onNewGame} disabled={busy} className="mt-4 rounded-lg bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50">Set up a new game</button>
      </section>}

      <aside className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/70" aria-label="Conversation with Dione during the chess game">
        <header className="flex shrink-0 items-center gap-2.5 border-b border-zinc-200 px-3 py-2.5 dark:border-zinc-800 sm:px-4">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-violet-500/10 text-violet-600 dark:text-violet-300"><Sparkles className="h-4 w-4" /></span>
          <div className="min-w-0 flex-1"><h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Dione</h2><p className="text-[10px] text-zinc-500">{busy ? "Thinking about the position" : "Here with you at the board"}</p></div>
          {busy && <span className="flex items-center gap-1.5 text-[10px] text-violet-500"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-violet-500" />Thinking</span>}
        </header>

        <div ref={transcriptRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 sm:p-4 chat-scroll">
          {visibleMessages.length ? visibleMessages.map((message) => message.role === "user" ? (
            <div key={message.id} className="flex justify-end">
              <div className="max-w-[92%] rounded-2xl rounded-br-md bg-violet-600 px-3 py-2 text-[13px] leading-relaxed text-white">{message.content}</div>
            </div>
          ) : (
            <div key={message.id} className="flex items-start gap-2">
              <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-violet-500/10 text-violet-500 dark:text-violet-300"><Sparkles className="h-3.5 w-3.5" /></span>
              <div className="min-w-0 max-w-[95%] rounded-2xl rounded-tl-md border border-zinc-200 bg-zinc-50 px-3 py-2 text-[13px] leading-relaxed text-zinc-800 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200">
                {message.content ? <RichMessageContent content={message.content} /> : <span className="inline-flex items-center gap-1.5 text-xs text-zinc-500"><span className="h-1 w-1 animate-bounce rounded-full bg-violet-500 [animation-delay:-.2s]" /><span className="h-1 w-1 animate-bounce rounded-full bg-violet-500 [animation-delay:-.1s]" /><span className="h-1 w-1 animate-bounce rounded-full bg-violet-500" /></span>}
              </div>
            </div>
          )) : <div className="flex h-full items-center justify-center px-5 text-center text-xs leading-relaxed text-zinc-500">Make a move, or just say what you’re thinking. I’ll keep up with the board.</div>}
          <div aria-hidden="true" />
        </div>

        {suggestions.length > 0 && !busy && <div className="flex shrink-0 gap-1.5 overflow-x-auto border-t border-zinc-200 px-3 py-2 dark:border-zinc-800 sm:px-4 chat-scroll" aria-label="Follow-up suggestions">
          {suggestions.map((text) => <button key={text} type="button" onClick={() => onSuggestion(text)} className="shrink-0 rounded-full border border-zinc-200 px-2.5 py-1 text-[10px] text-zinc-600 transition hover:border-violet-300 hover:text-violet-600 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-violet-500/50 dark:hover:text-violet-300">{text}</button>)}
        </div>}
        {composer}
      </aside>
    </div>
  );
}
