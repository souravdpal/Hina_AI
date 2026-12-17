export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export type Position = { board: string[]; turn: "w" | "b"; castling: string; ep: string; halfmove: number; fullmove: number };

export function parseFen(fen: string): Position {
  const [placement, turn, castling, ep, halfmove, fullmove] = fen.split(" ");
  if (!placement || (turn !== "w" && turn !== "b")) throw new Error("Invalid chess position.");
  const board: string[] = [];
  for (const row of placement.split("/")) {
    for (const char of row) {
      if (/^[1-8]$/.test(char)) board.push(...Array(Number(char)).fill(""));
      else if (/^[prnbqkPRNBQK]$/.test(char)) board.push(char);
      else throw new Error("Invalid piece in chess position.");
    }
  }
  if (board.length !== 64) throw new Error("Chess position must have 64 squares.");
  return { board, turn, castling: castling || "-", ep: ep || "-", halfmove: Number(halfmove) || 0, fullmove: Number(fullmove) || 1 };
}

export function toFen(position: Position) {
  const ranks: string[] = [];
  for (let row = 0; row < 8; row++) {
    let line = "";
    let empty = 0;
    for (let col = 0; col < 8; col++) {
      const piece = position.board[row * 8 + col];
      if (!piece) empty++;
      else {
        if (empty) line += empty;
        empty = 0;
        line += piece;
      }
    }
    if (empty) line += empty;
    ranks.push(line);
  }
  return [ranks.join("/"), position.turn, position.castling || "-", position.ep || "-", position.halfmove, position.fullmove].join(" ");
}

export function squareName(index: number) {
  return "abcdefgh"[index % 8] + (8 - Math.floor(index / 8));
}

export function squareIndex(square: string) {
  return (8 - Number(square[1])) * 8 + "abcdefgh".indexOf(square[0]);
}

const isWhite = (piece: string) => piece !== "" && piece === piece.toUpperCase();
const inBounds = (row: number, col: number) => row >= 0 && row < 8 && col >= 0 && col < 8;

function attacked(board: string[], target: number, byWhite: boolean) {
  const tr = Math.floor(target / 8), tc = target % 8;
  for (let from = 0; from < 64; from++) {
    const piece = board[from];
    if (!piece || isWhite(piece) !== byWhite) continue;
    const row = Math.floor(from / 8), col = from % 8;
    const dr = tr - row, dc = tc - col, type = piece.toLowerCase();
    if (type === "p" && dr === (byWhite ? -1 : 1) && Math.abs(dc) === 1) return true;
    if (type === "n" && Math.abs(dr) * Math.abs(dc) === 2) return true;
    if (type === "k" && Math.max(Math.abs(dr), Math.abs(dc)) === 1) return true;
    const diagonal = Math.abs(dr) === Math.abs(dc) && dr !== 0;
    const straight = (dr === 0) !== (dc === 0);
    if ((type === "b" && !diagonal) || (type === "r" && !straight) || (type === "q" && !diagonal && !straight)) continue;
    if (["b", "r", "q"].includes(type) && (diagonal || straight)) {
      const sr = Math.sign(dr), sc = Math.sign(dc);
      let r = row + sr, c = col + sc, clear = true;
      while (r !== tr || c !== tc) {
        if (board[r * 8 + c]) { clear = false; break; }
        r += sr; c += sc;
      }
      if (clear) return true;
    }
  }
  return false;
}

function inCheck(board: string[], white: boolean) {
  const king = board.findIndex((piece) => piece === (white ? "K" : "k"));
  return king < 0 || attacked(board, king, !white);
}

function applyUnchecked(position: Position, from: number, to: number, promotion = "q"): Position {
  const board = [...position.board];
  const piece = board[from], captured = board[to];
  board[to] = piece;
  board[from] = "";
  if (piece.toLowerCase() === "p" && (to < 8 || to >= 56)) board[to] = isWhite(piece) ? promotion.toUpperCase() : promotion;
  if (piece.toLowerCase() === "p" && position.ep !== "-" && to === squareIndex(position.ep) && from % 8 !== to % 8 && !captured) board[to + (isWhite(piece) ? 8 : -8)] = "";
  if (piece.toLowerCase() === "k" && Math.abs(to - from) === 2) {
    const rookFrom = to > from ? from + 3 : from - 4;
    const rookTo = to > from ? from + 1 : from - 1;
    board[rookTo] = board[rookFrom]; board[rookFrom] = "";
  }
  let castling = position.castling;
  if (piece === "K" || from === 60) castling = castling.replace(/[KQ]/g, "");
  if (piece === "k" || from === 4) castling = castling.replace(/[kq]/g, "");
  if (from === 63 || to === 63) castling = castling.replace("K", "");
  if (from === 56 || to === 56) castling = castling.replace("Q", "");
  if (from === 7 || to === 7) castling = castling.replace("k", "");
  if (from === 0 || to === 0) castling = castling.replace("q", "");
  const ep = piece.toLowerCase() === "p" && Math.abs(to - from) === 16 ? squareName((from + to) / 2) : "-";
  const white = position.turn === "w";
  return { board, turn: white ? "b" : "w", castling: castling || "-", ep, halfmove: piece.toLowerCase() === "p" || captured ? 0 : position.halfmove + 1, fullmove: position.fullmove + (white ? 0 : 1) };
}

export function legalMovesFrom(fen: string, from: number): number[] {
  const position = parseFen(fen);
  const piece = position.board[from];
  if (!piece || isWhite(piece) !== (position.turn === "w")) return [];
  const row = Math.floor(from / 8), col = from % 8, type = piece.toLowerCase();
  const candidates: number[] = [];
  const add = (r: number, c: number) => {
    if (!inBounds(r, c)) return false;
    const to = r * 8 + c;
    if (position.board[to] && isWhite(position.board[to]) === isWhite(piece)) return false;
    candidates.push(to);
    return !position.board[to];
  };
  if (type === "p") {
    const d = isWhite(piece) ? -1 : 1, start = isWhite(piece) ? 6 : 1;
    const one = row + d;
    if (inBounds(one, col) && !position.board[one * 8 + col]) {
      candidates.push(one * 8 + col);
      const two = row + d * 2;
      if (row === start && !position.board[two * 8 + col]) candidates.push(two * 8 + col);
    }
    for (const dc of [-1, 1]) {
      const r = row + d, c = col + dc;
      if (!inBounds(r, c)) continue;
      const target = r * 8 + c;
      if ((position.board[target] && isWhite(position.board[target]) !== isWhite(piece)) || position.ep === squareName(target)) candidates.push(target);
    }
  } else if (type === "n") {
    for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) add(row + dr, col + dc);
  } else if (type === "k") {
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (dr || dc) add(row + dr, col + dc);
    const home = isWhite(piece) ? 60 : 4, side = isWhite(piece) ? "w" : "b";
    if (from === home && !inCheck(position.board, isWhite(piece))) {
      const short = side === "w" ? "K" : "k", long = side === "w" ? "Q" : "q";
      if (position.castling.includes(short) && !position.board[home + 1] && !position.board[home + 2] && !attacked(position.board, home + 1, !isWhite(piece)) && !attacked(position.board, home + 2, !isWhite(piece))) candidates.push(home + 2);
      if (position.castling.includes(long) && !position.board[home - 1] && !position.board[home - 2] && !position.board[home - 3] && !attacked(position.board, home - 1, !isWhite(piece)) && !attacked(position.board, home - 2, !isWhite(piece))) candidates.push(home - 2);
    }
  } else {
    const directions = type === "b" ? [[-1,-1],[-1,1],[1,-1],[1,1]] : type === "r" ? [[-1,0],[1,0],[0,-1],[0,1]] : [[-1,-1],[-1,1],[1,-1],[1,1],[-1,0],[1,0],[0,-1],[0,1]];
    for (const [dr, dc] of directions) {
      let r = row + dr, c = col + dc;
      while (add(r, c)) { r += dr; c += dc; }
    }
  }
  return candidates.filter((to) => !inCheck(applyUnchecked(position, from, to).board, isWhite(piece)));
}

export function playUci(fen: string, move: string) {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move)) throw new Error("Engine returned an invalid move.");
  const position = parseFen(fen), from = squareIndex(move.slice(0, 2)), to = squareIndex(move.slice(2, 4));
  if (!legalMovesFrom(fen, from).includes(to)) throw new Error("Move is not legal in this position.");
  return toFen(applyUnchecked(position, from, to, move[4] || "q"));
}

export function gameStatus(fen: string) {
  const position = parseFen(fen);
  const hasMove = position.board.some((piece, index) => piece && isWhite(piece) === (position.turn === "w") && legalMovesFrom(fen, index).length);
  return hasMove ? inCheck(position.board, position.turn === "w") ? "Check" : "In progress" : inCheck(position.board, position.turn === "w") ? "Checkmate" : "Draw by stalemate";
}

export function moveToSan(fen: string, move: string) {
  const position = parseFen(fen);
  const from = squareIndex(move.slice(0, 2));
  const to = squareIndex(move.slice(2, 4));
  const piece = position.board[from];
  if (!piece) return move;
  const type = piece.toLowerCase();
  if (type === "k" && Math.abs(to - from) === 2) return to > from ? "O-O" : "O-O-O";

  const capture = Boolean(position.board[to]) || (type === "p" && position.ep === squareName(to) && from % 8 !== to % 8);
  let prefix = type === "p" ? "" : type.toUpperCase();
  if (type !== "p") {
    const rivals = position.board.flatMap((other, index) => {
      if (index === from || !other || other.toLowerCase() !== type || (other === other.toUpperCase()) !== (piece === piece.toUpperCase())) return [];
      return legalMovesFrom(fen, index).includes(to) ? [index] : [];
    });
    if (rivals.length) {
      const sameFile = rivals.some((index) => index % 8 === from % 8);
      const sameRank = rivals.some((index) => Math.floor(index / 8) === Math.floor(from / 8));
      prefix += !sameFile ? "abcdefgh"[from % 8] : !sameRank ? String(8 - Math.floor(from / 8)) : squareName(from);
    }
  } else if (capture) {
    prefix = "abcdefgh"[from % 8];
  }
  const promotion = move[4] ? `=${move[4].toUpperCase()}` : "";
  let suffix = "";
  try {
    const next = gameStatus(playUci(fen, move));
    suffix = next === "Checkmate" ? "#" : next === "Check" ? "+" : "";
  } catch { /* The board validates a move before asking for its SAN. */ }
  return `${prefix}${capture ? "x" : ""}${squareName(to)}${promotion}${suffix}`;
}

export function sanHistory(moves: string[]) {
  let fen = START_FEN;
  return moves.map((move, index) => {
    const san = moveToSan(fen, move);
    try { fen = playUci(fen, move); } catch { return san; }
    return index % 2 === 0 ? `${Math.floor(index / 2) + 1}. ${san}` : san;
  });
}

export const PIECES: Record<string, string> = { K:"♔", Q:"♕", R:"♖", B:"♗", N:"♘", P:"♙", k:"♚", q:"♛", r:"♜", b:"♝", n:"♞", p:"♟" };
