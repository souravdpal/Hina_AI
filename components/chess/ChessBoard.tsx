"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Flag, RotateCcw, Swords, X } from "lucide-react";
import type { DragEvent } from "react";
import type { SkillGuiArtifact } from "@/interface/chat";
import { gameStatus, legalMovesFrom, parseFen, playUci, sanHistory, squareIndex, squareName, START_FEN } from "./chess";

const MOODS = [
  { id: "playful", label: "Playful", level: 3, tone: "Easygoing" },
  { id: "relaxed", label: "Relaxed", level: 8, tone: "Casual" },
  { id: "focused", label: "Focused", level: 13, tone: "Sharp" },
  { id: "competitive", label: "Competitive", level: 18, tone: "Strong" },
] as const;

type ChessBoardProps = {
  artifact: SkillGuiArtifact;
  onMove: (artifact: SkillGuiArtifact, nextFen: string, uciMove: string, mood: string, level: number) => void;
  onSettingsChange: (artifact: SkillGuiArtifact, mood: string, level: number) => void;
  onNewGame?: () => void;
  onStopGame?: () => void;
  onResign?: () => void;
  onRetryEngine?: () => void;
  busy?: boolean;
  playerName?: string;
};

function Piece({ piece }: { piece: string }) {
  const white = piece === piece.toUpperCase();
  const fill = white ? "url(#piece-white)" : "url(#piece-black)";
  const stroke = white ? "#5b6471" : "#d5c18e";
  const kind = piece.toLowerCase();
  const body = {
    p: "M50 31c-8 0-13 6-13 13 0 6 3 10 8 13-2 4-6 8-9 13l-3 6h34l-3-6c-3-5-7-9-9-13 5-3 8-7 8-13 0-7-5-13-13-13ZM28 79h44l5 7H23l5-7Z",
    r: "M30 22h12v8h7v-8h9v8h7v-8h7v19l-6 4v26H37V45l-7-4V22Zm3 54h34l5 9H26l7-9Z",
    n: "M28 77h47l4 8H23l5-8Zm7-7 5-13-5-11 7-14 13-8 13 5 7 13-7 4-4-7-8 2-3 8 9 8 6 13H35Zm20-34a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
    b: "M50 20c9 8 14 15 13 22-1 5-4 8-8 11 4 5 8 10 10 17H35c2-7 6-12 10-17-4-3-7-6-8-11-1-7 4-14 13-22Zm-3 3 7 10-8 1 5-8-4-3ZM30 76h40l6 9H24l6-9Z",
    q: "M25 31a5 5 0 1 1 10 0c0 2-1 3-2 4l7 7 8-13a5 5 0 1 1 5 0l8 13 7-7a5 5 0 1 1 6 2l-6 27H32l-6-27c-1-1-1-2-1-3Zm10 38h30l4 7H31l4-7Zm-7 10h44l5 8H23l5-8Z",
    k: "M47 17h6v8h8v6h-8v7h-6v-7h-8v-6h8v-8Zm3 22c-8 0-13 6-13 13 0 5 3 8 7 11-4 4-8 9-10 16h32c-2-7-6-12-10-16 4-3 7-6 7-11 0-7-5-13-13-13ZM30 81h40l6 7H24l6-7Z",
  }[kind] ?? "";

  return (
    <svg aria-hidden="true" viewBox="0 0 100 100" className="pointer-events-none h-[78%] w-[78%] overflow-hidden object-contain drop-shadow-[0_3px_2px_rgba(0,0,0,.24)]">
      <defs>
        <linearGradient id="piece-white" x1="0" x2="1" y1="0" y2="1"><stop stopColor="#fffef8" /><stop offset=".58" stopColor="#f0eee7" /><stop offset="1" stopColor="#d7d5cd" /></linearGradient>
        <linearGradient id="piece-black" x1="0" x2="1" y1="0" y2="1"><stop stopColor="#465266" /><stop offset=".55" stopColor="#283243" /><stop offset="1" stopColor="#151c29" /></linearGradient>
      </defs>
      <path d={body} fill={fill} stroke={stroke} strokeWidth="2.2" strokeLinejoin="round" />
      {kind === "b" && <path d="m48 31 7-2-5 7" fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" />}
      {kind === "n" && <path d="M42 48c4-5 10-8 18-7M55 39a2 2 0 1 0 0 .1" fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" />}
      {kind === "k" && <path d="M34 74h32" stroke={stroke} strokeWidth="2" strokeLinecap="round" opacity=".6" />}
      {kind === "q" && <path d="M37 60h26" stroke={stroke} strokeWidth="2" strokeLinecap="round" opacity=".6" />}
    </svg>
  );
}

function squareLabel(piece: string, square: string) {
  if (!piece) return `${square}, empty`;
  const names: Record<string, string> = { p: "pawn", r: "rook", n: "knight", b: "bishop", q: "queen", k: "king" };
  return `${square}, ${piece === piece.toUpperCase() ? "white" : "black"} ${names[piece.toLowerCase()]}`;
}

const WHITE_CAPTURE_GLYPHS: Record<string, string> = { p: "♙", n: "♘", b: "♗", r: "♖", q: "♕" };
const BLACK_CAPTURE_GLYPHS: Record<string, string> = { p: "♟", n: "♞", b: "♝", r: "♜", q: "♛" };
const INITIAL_PIECE_COUNTS: Record<string, number> = { p: 8, n: 2, b: 2, r: 2, q: 1 };

function capturedPieces(board: string[], white: boolean) {
  const counts: Record<string, number> = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  for (const piece of board) {
    if (!piece || (piece === piece.toUpperCase()) !== white) continue;
    const type = piece.toLowerCase();
    if (type in counts) counts[type]++;
  }
  return Object.entries(INITIAL_PIECE_COUNTS).flatMap(([type, initial]) => Array.from({ length: Math.max(0, initial - counts[type]) }, () => type));
}

function evaluationValue(evaluation?: string) {
  if (!evaluation) return 0;
  if (/^-?M\d+$/i.test(evaluation)) return evaluation.startsWith("-") ? -10000 : 10000;
  const parsed = Number(evaluation);
  return Number.isFinite(parsed) ? parsed * 100 : 0;
}

export function ChessBoard({ artifact, onMove, onSettingsChange, onNewGame, onStopGame, onResign, onRetryEngine, busy: externalBusy = false, playerName = "You" }: ChessBoardProps) {
  const fen = artifact.fen || START_FEN;
  const position = useMemo(() => parseFen(fen), [fen]);
  const status = useMemo(() => gameStatus(fen), [fen]);
  const [selected, setSelected] = useState<number | null>(null);
  const [targets, setTargets] = useState<number[]>([]);
  const [error, setError] = useState("");
  const [boardSize, setBoardSize] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [promotion, setPromotion] = useState<{ from: number; to: number } | null>(null);
  const dragFromRef = useRef<number | null>(null);
  const boardViewportRef = useRef<HTMLDivElement>(null);
  const mood = MOODS.find((item) => item.id === artifact.mood) ?? MOODS[1];
  const moves = artifact.moves ?? [];
  const lastMove = moves[moves.length - 1];
  const lastSquares = lastMove ? [squareIndex(lastMove.slice(0, 2)), squareIndex(lastMove.slice(2, 4))] : [];
  const ended = status === "Checkmate" || status.startsWith("Draw") || ["checkmate", "stalemate", "draw", "finished"].includes((artifact.gameStatus ?? "").toLowerCase());
  const statusLabel = ({ checkmate: "Checkmate", stalemate: "Draw", draw: "Draw", check: "Check" } as Record<string, string>)[(artifact.gameStatus ?? "").toLowerCase()] ?? status;
  const isUserTurn = position.turn === "w";
  const busy = artifact.waitingForHina === true || externalBusy;
  const notation = useMemo(() => sanHistory(moves), [moves]);
  const capturedWhite = useMemo(() => capturedPieces(position.board, true), [position.board]);
  const capturedBlack = useMemo(() => capturedPieces(position.board, false), [position.board]);
  const materialBalance = position.board.reduce((balance, piece) => {
    const value = ({ p: 1, n: 3, b: 3, r: 5, q: 9 } as Record<string, number>)[piece.toLowerCase()] ?? 0;
    return !piece ? balance : balance + (piece === piece.toUpperCase() ? value : -value);
  }, 0);
  const whiteAdvantage = evaluationValue(artifact.evaluation);
  const whiteShare = Math.max(0.04, Math.min(0.96, 0.5 + whiteAdvantage / 1200));
  const checkedKingIndex = status === "Check" ? position.board.findIndex((piece) => piece === (position.turn === "w" ? "K" : "k")) : -1;
  const displaySquares = Array.from({ length: 64 }, (_, displayIndex) => ({
    index: flipped ? 63 - displayIndex : displayIndex,
    row: Math.floor(displayIndex / 8),
    col: displayIndex % 8,
  }));

  useEffect(() => {
    const viewport = boardViewportRef.current;
    if (!viewport) return;
    const measure = () => {
      const styles = window.getComputedStyle(viewport);
      const horizontalPadding = Number.parseFloat(styles.paddingLeft) + Number.parseFloat(styles.paddingRight);
      const verticalPadding = Number.parseFloat(styles.paddingTop) + Number.parseFloat(styles.paddingBottom);
      const width = viewport.clientWidth - horizontalPadding - 24;
      const height = viewport.clientHeight - verticalPadding;
      setBoardSize(Math.max(0, Math.floor(Math.min(width, height))));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setSelected(null);
    setTargets([]);
    setError("");
    setPromotion(null);
  }, [artifact.gameId, fen]);

  const commitMove = (from: number, to: number, promotionPiece = "q") => {
    const promote = position.board[from].toLowerCase() === "p" && (to < 8 || to >= 56);
    const move = squareName(from) + squareName(to) + (promote ? promotionPiece : "");
    try {
      const nextFen = playUci(fen, move);
      setSelected(null);
      setTargets([]);
      setPromotion(null);
      onMove(artifact, nextFen, move, mood.id, artifact.skillLevel ?? mood.level);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That move could not be played.");
    }
  };

  const chooseSquare = (index: number) => {
    if (busy || !isUserTurn || ended) return;
    setError("");
    if (selected !== null && targets.includes(index)) {
      if (position.board[selected].toLowerCase() === "p" && (index < 8 || index >= 56)) {
        setPromotion({ from: selected, to: index });
        return;
      }
      commitMove(selected, index);
      return;
    }
    const piece = position.board[index];
    if (piece && piece === piece.toUpperCase()) {
      setSelected(index);
      setTargets(legalMovesFrom(fen, index));
    } else {
      setSelected(null);
      setTargets([]);
    }
  };

  const changeMood = (id: string) => {
    const nextMood = MOODS.find((item) => item.id === id) ?? MOODS[1];
    onSettingsChange(artifact, nextMood.id, nextMood.level);
  };

  const dropOnSquare = (event: DragEvent<HTMLButtonElement>, to: number) => {
    event.preventDefault();
    const from = dragFromRef.current;
    dragFromRef.current = null;
    if (from === null || !legalMovesFrom(fen, from).includes(to)) return;
    if (position.board[from].toLowerCase() === "p" && (to < 8 || to >= 56)) setPromotion({ from, to });
    else commitMove(from, to);
  };

  return (
    <section className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-[#111821] text-zinc-100 shadow-sm dark:border-zinc-700/80" aria-label="Chess board">
      <header className="flex shrink-0 items-center gap-2 border-b border-white/10 px-3 py-2 sm:px-4">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-violet-500/15 text-violet-300"><Swords className="h-4 w-4" /></span>
        <div className="min-w-0"><h2 className="text-xs font-semibold sm:text-sm">Dione</h2><p className="text-[10px] text-zinc-400">Level {artifact.skillLevel ?? mood.level}/20 · Black {materialBalance < 0 ? `+${Math.abs(materialBalance)}` : materialBalance > 0 ? `−${materialBalance}` : "even"}</p></div>
        <div className="ml-2 flex min-w-0 flex-1 items-center gap-1 text-lg leading-none text-zinc-300" aria-label="White pieces captured by Dione">{capturedWhite.map((piece, index) => <span key={`${piece}-${index}`} className="text-[15px]">{WHITE_CAPTURE_GLYPHS[piece]}</span>)}</div>
        <span className={`hidden items-center gap-1.5 text-[10px] sm:inline-flex ${busy ? "text-violet-300" : ended ? "text-zinc-400" : "text-emerald-300"}`}><span className={`h-1.5 w-1.5 rounded-full ${busy ? "animate-pulse bg-violet-400" : ended ? "bg-zinc-500" : "bg-emerald-400"}`} />{busy ? "Dione thinking" : ended ? statusLabel : status === "Check" ? "Check" : isUserTurn ? "Your move" : "Dione to move"}</span>
        <label className="relative flex shrink-0 items-center gap-1 text-[10px] text-zinc-400">
          <span className="hidden xl:inline">Mood</span>
          <select value={mood.id} onChange={(event) => changeMood(event.target.value)} disabled={busy || ended} aria-label="Dione's chess mood" className="appearance-none rounded-lg border border-white/10 bg-[#1a2330] py-1.5 pl-2 pr-6 text-[10px] text-zinc-100 outline-none transition focus:border-violet-400/60 disabled:opacity-50">
            {MOODS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select><ChevronDown className="pointer-events-none absolute right-1 h-3 w-3" />
        </label>
        {onNewGame && <button type="button" onClick={onNewGame} disabled={busy} className="hidden shrink-0 rounded-lg border border-white/10 px-2 py-1.5 text-[10px] text-zinc-300 transition hover:bg-white/[0.06] disabled:opacity-40 sm:inline-flex">New game</button>}
      </header>

      <div ref={boardViewportRef} className="relative flex min-h-0 flex-1 items-center justify-center gap-2 overflow-hidden p-0 sm:gap-3">
        <div className="relative h-full w-3 shrink-0 overflow-hidden rounded-full border border-white/15 bg-[#171d28]" aria-label={`Evaluation ${artifact.evaluation || "0.0"}`} title={`Dione: ${artifact.evaluation || "0.0"}`}>
          <span className="absolute inset-x-0 bottom-0 rounded-full bg-[#f3f1e9] transition-[height] duration-300 ease-out" style={{ height: `${whiteShare * 100}%` }} />
          <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-90 whitespace-nowrap rounded bg-black/70 px-1 py-0.5 text-[9px] font-semibold text-white">{artifact.evaluation || "0.0"}</span>
        </div>
        <div className="relative grid aspect-square h-full w-auto max-h-full max-w-[calc(100%-24px)] grid-cols-8 grid-rows-8 overflow-hidden rounded-lg border border-white/10 bg-[#ebecd0] shadow-[0_12px_35px_rgba(0,0,0,.3)]" style={{ gridTemplateColumns: "repeat(8, minmax(0, 1fr))", gridTemplateRows: "repeat(8, minmax(0, 1fr))", ...(boardSize ? { width: boardSize, height: boardSize } : {}) }}>
          {displaySquares.map(({ index, row, col }) => {
            const piece = position.board[index];
            const light = (row + col) % 2 === 0;
            const isSelected = selected === index;
            const isTarget = targets.includes(index);
            const isLast = lastSquares.includes(index);
            const canMove = !busy && isUserTurn && !ended && piece && piece === piece.toUpperCase();
            const checked = index === checkedKingIndex;
            return <button key={index} type="button" onClick={() => chooseSquare(index)} onDragStart={(event) => { if (!canMove) { event.preventDefault(); return; } dragFromRef.current = index; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", String(index)); setSelected(index); setTargets(legalMovesFrom(fen, index)); }} onDragOver={(event) => { if (selected !== null && targets.includes(index)) event.preventDefault(); }} onDrop={(event) => dropOnSquare(event, index)} draggable={Boolean(canMove)} aria-label={squareLabel(piece, squareName(index))} aria-pressed={isSelected} className={`group relative flex aspect-square h-full w-full min-h-0 min-w-0 touch-manipulation items-center justify-center overflow-hidden outline-none transition-colors duration-150 focus-visible:z-10 focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-amber-300/90 ${light ? "bg-[#ebecd0]" : "bg-[#739552]"} ${isLast ? "before:absolute before:inset-0 before:bg-amber-300/35" : ""} ${isSelected ? "z-[1] ring-[5px] ring-inset ring-amber-300/90" : ""} ${canMove ? "cursor-grab hover:brightness-110 active:cursor-grabbing" : isTarget ? "cursor-pointer hover:brightness-110" : "cursor-default"}`}>
              {col === 0 && <span className={`pointer-events-none absolute left-1 top-0.5 z-[3] rounded-sm px-0.5 text-[10px] font-semibold leading-none ${light ? "text-[#5c7044]" : "text-[#f5f5e8]"}`}>{flipped ? row + 1 : 8 - row}</span>}
              {row === 7 && <span className={`pointer-events-none absolute bottom-0.5 right-1 z-[3] rounded-sm px-0.5 text-[10px] font-semibold leading-none ${light ? "text-[#5c7044]" : "text-[#f5f5e8]"}`}>{(flipped ? "hgfedcba" : "abcdefgh")[col]}</span>}
              {checked && <span className="pointer-events-none absolute inset-0 z-[1] bg-[radial-gradient(circle,rgba(239,68,68,0.82)_0%,rgba(239,68,68,0)_72%)]" />}
              {piece && <Piece piece={piece} />}
              {isTarget && <span className={`pointer-events-none absolute z-[2] transition-transform duration-150 ${piece ? "inset-[7%] rounded-full border-[3px] border-[#243b31]/45 shadow-[inset_0_0_0_2px_rgba(255,255,255,.24)] sm:border-4" : "h-[24%] w-[24%] rounded-full bg-[#243b31]/35 shadow-[0_1px_3px_rgba(0,0,0,.3)] group-hover:scale-125"}`} />}
            </button>;
          })}
          {promotion && <div className="absolute inset-0 z-20 grid place-items-center bg-black/35 backdrop-blur-[1px]"><div className="rounded-xl border border-white/15 bg-[#141b26] p-3 shadow-xl"><p className="mb-2 text-center text-xs font-medium text-zinc-200">Promote pawn</p><div className="flex gap-2">{["q", "r", "b", "n"].map((piece) => <button key={piece} type="button" aria-label={`Promote to ${piece}`} onClick={() => commitMove(promotion.from, promotion.to, piece)} className="grid h-11 w-11 place-items-center rounded-lg bg-white/5 text-2xl transition hover:bg-amber-300/20">{WHITE_CAPTURE_GLYPHS[piece]}</button>)}</div></div></div>}
        </div>
      </div>

      <footer className="shrink-0 border-t border-white/10">
        {artifact.engineError && <div className="flex items-center justify-between gap-2 px-3 pt-1.5 text-[10px] text-rose-300"><span className="truncate">{artifact.engineError}</span>{onRetryEngine && <button type="button" onClick={onRetryEngine} disabled={busy} className="shrink-0 rounded-md bg-violet-500/15 px-2 py-1 text-violet-200 hover:bg-violet-500/25">Retry Dione</button>}</div>}
        <div className="flex min-h-7 items-center gap-2 overflow-hidden px-3 py-1 text-[10px] text-zinc-400"><span className="shrink-0 text-[9px] font-semibold uppercase tracking-wider text-zinc-500">Moves</span><div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto whitespace-nowrap text-zinc-300 chat-scroll">{notation.length ? notation.map((move, index) => <span key={`${index}-${move}`} className={index === notation.length - 1 ? "font-semibold text-amber-200" : "text-zinc-400"}>{move}</span>) : <span className="text-zinc-500">Starting position</span>}</div><span className="hidden shrink-0 text-zinc-500 sm:inline">{statusLabel}</span></div>
        <div className="flex min-h-10 items-center gap-2 border-t border-white/5 px-3 py-1.5 pl-12 sm:px-4 sm:pl-12">
          <div className="min-w-0"><p className="truncate text-xs font-semibold text-zinc-100">{playerName}</p><p className="text-[9px] text-zinc-500">White · {materialBalance > 0 ? `+${materialBalance} material` : materialBalance < 0 ? `${materialBalance} material` : "material even"}</p></div>
          <div className="ml-1 flex min-w-0 flex-1 items-center gap-1 text-sm leading-none text-zinc-400" aria-label="Black pieces captured by the player">{capturedBlack.map((piece, index) => <span key={`${piece}-${index}`} className="text-[13px]">{BLACK_CAPTURE_GLYPHS[piece]}</span>)}</div>
          <button type="button" onClick={() => setFlipped((value) => !value)} title="Flip board" aria-label="Flip board" className="shrink-0 rounded-md px-2 py-1 text-[10px] text-zinc-300 transition hover:bg-white/10"><RotateCcw className="mr-1 inline h-3 w-3" />Flip</button>
          {onResign && <button type="button" onClick={onResign} disabled={busy || ended} className="shrink-0 rounded-md px-2 py-1 text-[10px] text-amber-200 transition hover:bg-amber-400/10 disabled:opacity-40"><Flag className="mr-1 inline h-3 w-3" />Resign</button>}
          {onStopGame && <button type="button" onClick={onStopGame} className="shrink-0 rounded-md bg-rose-500/15 px-2 py-1 text-[10px] text-rose-200 transition hover:bg-rose-500/25"><X className="mr-1 inline h-3 w-3" />Stop game</button>}
        </div>
      </footer>
    </section>
  );
}
