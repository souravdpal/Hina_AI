"use client";

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { LocalPlayer } from "./LocalPlayer";
import { buildContextSummary } from "@/lib/ai/context-window";
import { useRouter } from "next/navigation";
import {
  AudioLines,
  ArrowDown,
  Code2,
  Download,
  FolderOpen,
  MoreHorizontal,
  Menu,
  Moon,
  PanelLeft,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
} from "lucide-react";
import type { AuthResponse, AuthUser } from "@/interface";
import type { UploadedChatFile } from "@/interface/chat";
import { ai } from "./ai";
import { ChatInput, type ComposerCommand } from "./ChatInput";
import { ChatSidebar } from "./ChatSidebar";
import { EmptyState } from "./EmptyState";
import { MessageBubble } from "./MessageBubble";
import { ActivityCard } from "./ActivityCard";
import { downloadChatMarkdown } from "@/lib/export-chat";
import { applyFontSettings, loadFontSettings } from "@/lib/font-settings";
import { ModeSelector } from "./ModeSelector";
import { getSettings, saveSetting, SaveSettingResult } from "./settingsApi";
import { SettingsModal } from "./SettingsModal";
import { PcExplorerModal } from "./PcExplorerModal";
import { SearchPanel } from "./SearchPanel";
import { WorkspacePanel } from "./WorkspacePanel";
import { DownloadsLibraryModal } from "./DownloadsLibraryModal";
import { speakText } from "./speech";
import { ChessRoom } from "@/components/chess/ChessRoom";
import Link from "next/link";
import type { SkillSummary } from "@/lib/ai/skills";
import { gameStatus, parseFen, playUci, sanHistory, squareIndex } from "@/components/chess/chess";
import {
  CHAT_MODES,
  ChatStreamEvent,
  ChatMode,
  ChatSession,
  ChatSettings,
  createEmptySession,
  DEFAULT_CHAT_SETTINGS,
  Message,
  normalizeChatSettings,
  SkillGuiArtifact,
} from "./types";

type SubmitOptions = { session?: ChatSession; modelContext?: string; gameId?: string; hideUserInChessRoom?: boolean; silentPrompt?: boolean };
type RpCharacterOption = { id: string; name: string; imageUrl: string; tagline: string };
const CHESS_STORAGE_KEY = "hina-active-chess-games-v1";

function lastChessBoard(session: ChatSession): SkillGuiArtifact | undefined {
  for (const message of [...session.messages].reverse()) {
    const board = [...(message.skillArtifacts ?? [])].reverse().find((artifact) => artifact.kind === "chess_board");
    if (board) return board;
  }
  return undefined;
}

function readSavedChessBoards(): Record<string, SkillGuiArtifact> {
  try {
    const saved = JSON.parse(localStorage.getItem(CHESS_STORAGE_KEY) || "{}") as Record<string, unknown>;
    const entries = Object.entries(saved).filter((entry): entry is [string, SkillGuiArtifact] => {
      const value = entry[1];
      return Boolean(value && typeof value === "object" && (value as SkillGuiArtifact).kind === "chess_board" && typeof (value as SkillGuiArtifact).fen === "string");
    });
    return Object.fromEntries(entries);
  } catch {
    return {};
  }
}

function restoreChessBoards(sessions: ChatSession[]) {
  const saved = readSavedChessBoards();
  return sessions.map((session) => {
    const board = session.chessState ?? saved[session.id];
    if (!board) return session;
    const hasBoard = session.messages.some((message) => message.skillArtifacts?.some((artifact) => artifact.kind === "chess_board" && artifact.gameId === board.gameId));
    if (hasBoard) return {
      ...session,
      messages: session.messages.map((message) => ({
        ...message,
        skillArtifacts: message.skillArtifacts?.map((artifact) => artifact.kind === "chess_board" && artifact.gameId === board.gameId ? { ...board, waitingForHina: false } : artifact),
      })),
    };
    return {
      ...session,
      messages: [...session.messages, {
        id: `chess-state-${board.gameId ?? session.id}`,
        role: "assistant" as const,
        content: "",
        timestamp: formatTime(),
        mode: session.mode,
        internal: true,
        skillArtifacts: [{ ...board, waitingForHina: false }],
      }],
    };
  });
}

function chessMaterial(fen: string) {
  const values: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  const { board } = parseFen(fen);
  return board.reduce((balance, piece) => {
    if (!piece || piece.toLowerCase() === "k") return balance;
    const value = values[piece.toLowerCase()] ?? 0;
    return balance + (piece === piece.toUpperCase() ? value : -value);
  }, 0);
}

function chessModelContext(board: SkillGuiArtifact, requireMove: boolean) {
  const position = parseFen(board.fen ?? "");
  const status = gameStatus(board.fen ?? "");
  const balance = chessMaterial(board.fen ?? "");
  const material = balance > 0 ? `White is ahead by ${balance} points.` : balance < 0 ? `Black is ahead by ${Math.abs(balance)} points.` : "Material is equal.";
  const lines = [
    board.active === false ? "[HINA CHESS SUMMARY]" : requireMove ? "[HINA CHESS MOVE REQUIRED]" : "[HINA CHESS CONTEXT]",
    `game_id: ${board.gameId ?? ""}`,
    `fen: ${board.fen ?? ""}`,
    `move_history_san: ${sanHistory(board.moves ?? []).join(" ") || "none"}`,
    `move_history_uci: ${(board.moves ?? []).join(" ") || "none"}`,
    `turn: ${position.turn === "w" ? "White" : "Black"}`,
    `status: ${status}`,
    `white_material_balance: ${material}`,
    `Stockfish evaluation from White's perspective: ${board.evaluation || "not evaluated yet"}`,
    `mood: ${board.mood ?? "relaxed"}`,
    `skill_level: ${board.skillLevel ?? 8}/20`,
  ];
  if (board.summary) lines.push(`summary: ${board.summary}`);
  if (board.active === false) lines.push("The game has ended. Do not make another move unless the user starts a new game. You can discuss the final position naturally.");
  else if (requireMove) lines.push("The user just moved. Call stockfish-chess.choose_move using this exact FEN, game_id, and skill_level. Wait for the result, then respond in Dione's natural voice.");
  else lines.push("This is the current position for conversation. Do not make a move unless the user explicitly asks Dione to move.");
  return lines.join("\n");
}

function chessSquareName(uci: string) {
  return `${uci.slice(0, 2)}–${uci.slice(2, 4)}${uci[4] ? `=${uci[4].toUpperCase()}` : ""}`;
}

function isCapture(fen: string, move: string) {
  try {
    const position = parseFen(fen);
    const from = squareIndex(move.slice(0, 2));
    const to = squareIndex(move.slice(2, 4));
    return Boolean(position.board[to]) || (position.board[from]?.toLowerCase() === "p" && position.ep === move.slice(2, 4) && move[0] !== move[2]);
  } catch {
    return false;
  }
}

function evaluationCentipawns(evaluation?: string) {
  if (!evaluation) return null;
  const mate = evaluation.match(/^(-?)M(\d+)$/i);
  if (mate) return (mate[1] ? -1 : 1) * 10_000;
  const pawns = Number(evaluation);
  return Number.isFinite(pawns) ? pawns * 100 : null;
}

function isFinishedChessGame(board?: SkillGuiArtifact) {
  if (!board?.fen || board.active === false || ["checkmate", "stalemate", "draw", "finished", "stopped"].includes((board.gameStatus ?? "").toLowerCase())) return true;
  try { return gameStatus(board.fen) === "Checkmate" || gameStatus(board.fen).startsWith("Draw"); }
  catch { return false; }
}

function formatTime(): string {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatAttachedFileSize(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function subscribeTheme(callback: () => void) {
  window.addEventListener("hina-theme-change", callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener("hina-theme-change", callback);
    window.removeEventListener("storage", callback);
  };
}

function getThemeSnapshot(): boolean {
  const saved = localStorage.getItem("hina-theme");
  if (saved) return saved === "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function ChatWorkspace() {
  useEffect(() => { applyFontSettings(loadFontSettings()); }, []);
  const router = useRouter();
  const [sessions, setSessions] = useState<ChatSession[]>(() => [createEmptySession("coding")]);
  const [activeSessionId, setActiveSessionId] = useState<string>("session-default");
  const activeSessionIdRef = useRef(activeSessionId);
  useEffect(() => { activeSessionIdRef.current = activeSessionId; }, [activeSessionId]);
  const [pinnedMedia, setPinnedMedia] = useState<{ artifact: SkillGuiArtifact; sessionId: string } | null>(null);
  useEffect(() => {
    const onMedia = (ev: Event) => {
      const artifact = (ev as CustomEvent<SkillGuiArtifact>).detail;
      if (!artifact || artifact.kind !== "player") return;
      setPinnedMedia({ artifact, sessionId: activeSessionIdRef.current });
    };
    const onClear = () => setPinnedMedia(null);
    window.addEventListener("hina:active-media", onMedia);
    window.addEventListener("hina:active-media-clear", onClear);
    return () => {
      window.removeEventListener("hina:active-media", onMedia);
      window.removeEventListener("hina:active-media-clear", onClear);
    };
  }, []);
  const [input, setInput] = useState("");
  const [attachedFiles, setAttachedFiles] = useState<UploadedChatFile[]>([]);
  const [isUploadingFiles, setIsUploadingFiles] = useState(false);
  const [fileError, setFileError] = useState("");
  const [allowCrossModeContext, setAllowCrossModeContext] = useState(true);
  const isDark = useSyncExternalStore(subscribeTheme, getThemeSnapshot, () => false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [settings, setSettings] = useState<ChatSettings>(DEFAULT_CHAT_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const [workspaceCount, setWorkspaceCount] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true);
  const [isWaitingForResponse, setIsWaitingForResponse] = useState(false);
  const [isChessEngineBusy, setIsChessEngineBusy] = useState(false);
  const [streamingMessageId, setStreamingMessageId] = useState<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [rpCharacters, setRpCharacters] = useState<RpCharacterOption[]>([]);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [pcOpen, setPcOpen] = useState(false);
  const [chessStateReady, setChessStateReady] = useState(false);
  const [historyRetryToken, setHistoryRetryToken] = useState(0);
  const [historyLoadError, setHistoryLoadError] = useState("");
  const openNonceRef = useRef(0);
  const [visionOpenRequest, setVisionOpenRequest] = useState<{ searchId?: string; resultId?: string; index?: number; nonce: number } | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const stopStreamingRef = useRef(false);
  const activeChatRequestRef = useRef<AbortController | null>(null);
  const responseAnchorRef = useRef<string | null>(null);
  const stoppedGamesRef = useRef(new Set<string>());
  const uploadGenerationRef = useRef(0);
  const pendingRpSessionIdRef = useRef<string | null>(null);

  useEffect(() => {
    const pauseOtherMedia = (event: Event) => {
      const active = event.target;
      if (!(active instanceof HTMLMediaElement)) return;
      document.querySelectorAll<HTMLMediaElement>("audio, video").forEach((media) => {
        if (media !== active && !media.paused) media.pause();
      });
    };
    document.addEventListener("play", pauseOtherMedia, true);
    return () => document.removeEventListener("play", pauseOtherMedia, true);
  }, []);

  const activeSession =
    sessions.find((s) => s.id === activeSessionId) ?? sessions[0];
  const activeRpCharacter = rpCharacters.find((character) => character.id === activeSession.rpCharacterId);
  const visibleMessages = activeSession.messages.filter((message) => !message.internal);
  const latestMessage = visibleMessages[visibleMessages.length - 1];
  const currentBoard = lastChessBoard(activeSession);
  const isChessRoom = Boolean(currentBoard && currentBoard.active !== false);
  const isTurnActive = isWaitingForResponse || Boolean(streamingMessageId);
  const activityCardMessage = !isChessRoom && isTurnActive && latestMessage?.role === "assistant" && latestMessage.activityFeed?.length ? latestMessage : null;
  const hasPendingInteractivePrompt = Boolean(
    isWaitingForResponse &&
    latestMessage?.role === "assistant" &&
    latestMessage.content !== "Stopped by you." &&
    latestMessage.skillArtifacts?.some((artifact) => artifact.kind === "jsx" || artifact.kind === "permission_request"),
  );
  // Sync Tailwind .dark class onto <html>
  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
  }, [isDark]);

  useEffect(() => () => {
    activeChatRequestRef.current?.abort();
    activeChatRequestRef.current = null;
  }, []);

  // Fetch authenticated user & user-scoped settings on mount
  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<AuthResponse>) : null))
      .then((data) => {
        if (!active) return;
        if (data?.ok && data.user) {
          setUser(data.user);
        } else {
          router.replace("/login");
        }
      })
      .catch(() => {});

    getSettings()
      .then((res) => {
        if (!active || !res?.ok) return;
        const payload = res.settings ?? res;
        setSettings(normalizeChatSettings(payload));
      })
      .catch(() => {});
    fetch("/api/rp/characters", { cache: "no-store" })
      .then((response) => response.ok ? response.json() as Promise<{ characters?: RpCharacterOption[] }> : null)
      .then((data) => { if (active && data?.characters) setRpCharacters(data.characters); })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [router]);

  useEffect(() => {
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    fetch("/api/chat", { cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error(`Chat history request failed (${response.status}).`);
        return response.json() as Promise<{ conversations?: ChatSession[]; skills?: SkillSummary[] }>;
      })
      .then((data) => {
        if (!active || !data) return;
        setHistoryLoadError("");
        setSkills(data.skills ?? []);
        const requestedCharacter = new URLSearchParams(window.location.search).get("rpCharacter");
        const requestedConversation = new URLSearchParams(window.location.search).get("conversation");
        if (data.conversations?.length) {
          if (requestedCharacter && /^[\w-]{1,100}$/.test(requestedCharacter)) {
            const newSession: ChatSession = { id: `session-${crypto.randomUUID()}`, title: "New roleplay", updatedAt: "Just now", mode: "rp", modeIsolated: true, rpCharacterId: requestedCharacter, messages: [] };
            pendingRpSessionIdRef.current = newSession.id;
            setSessions([newSession, ...restoreChessBoards(data.conversations)]);
            setActiveSessionId(newSession.id);
            window.history.replaceState({}, "", "/");
          } else {
            const restored = restoreChessBoards(data.conversations);
            const pendingId = pendingRpSessionIdRef.current;
            setSessions((current) => {
              const pending = pendingId ? current.find((session) => session.id === pendingId && !restored.some((saved) => saved.id === pendingId)) : undefined;
              return [...(pending ? [pending] : []), ...restored];
            });
            const requestedSession = requestedConversation && /^[\w-]{1,100}$/.test(requestedConversation)
              ? restored.find((session) => session.id === requestedConversation)
              : undefined;
            setActiveSessionId(requestedSession?.id ?? (pendingId && !restored.some((session) => session.id === pendingId) ? pendingId : data.conversations[0].id));
            if (requestedSession) window.history.replaceState({}, "", "/");
            if (restored.some((session) => session.id === pendingId)) pendingRpSessionIdRef.current = null;
          }
        } else if (requestedCharacter && /^[\w-]{1,100}$/.test(requestedCharacter)) {
          const newSession: ChatSession = { id: `session-${crypto.randomUUID()}`, title: "New roleplay", updatedAt: "Just now", mode: "rp", modeIsolated: true, rpCharacterId: requestedCharacter, messages: [] };
          pendingRpSessionIdRef.current = newSession.id;
          setSessions([newSession]); setActiveSessionId(newSession.id); window.history.replaceState({}, "", "/");
        }
        setChessStateReady(true);
      })
      .catch(() => {
        if (!active) return;
        setHistoryLoadError("Saved conversations are still on this device, but the history service did not load them.");
        setChessStateReady(true);
        const requestedCharacter = new URLSearchParams(window.location.search).get("rpCharacter");
        if (requestedCharacter && /^[\w-]{1,100}$/.test(requestedCharacter)) {
          const newSession: ChatSession = { id: `session-${crypto.randomUUID()}`, title: "New roleplay", updatedAt: "Just now", mode: "rp", modeIsolated: true, rpCharacterId: requestedCharacter, messages: [] };
          pendingRpSessionIdRef.current = newSession.id;
          setSessions((current) => [newSession, ...current]);
          setActiveSessionId(newSession.id);
          window.history.replaceState({}, "", "/");
        }
        if (historyRetryToken === 0) retryTimer = setTimeout(() => { if (active) setHistoryRetryToken(1); }, 1000);
      });
    return () => { active = false; if (retryTimer) clearTimeout(retryTimer); };
  }, [historyRetryToken]);

  useEffect(() => {
    if (!chessStateReady) return;
    const games = Object.fromEntries(sessions.flatMap((session) => {
      const board = lastChessBoard(session);
      return board ? [[session.id, board]] : [];
    }));
    try { localStorage.setItem(CHESS_STORAGE_KEY, JSON.stringify(games)); } catch { /* Storage can be unavailable in private browsing. */ }
  }, [sessions, chessStateReady]);

  const handleLogout = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      router.replace("/login");
      router.refresh();
    }
  };

  const handleSaveSettings = async (next: ChatSettings): Promise<SaveSettingResult> => {
    const res = await saveSetting(next);
    if (res?.ok) {
      setSettings(normalizeChatSettings(res.settings ?? next));
    }
    return res;
  };

  const toggleTheme = () => {
    const next = !isDark;
    localStorage.setItem("hina-theme", next ? "dark" : "light");
    window.dispatchEvent(new Event("hina-theme-change"));
  };

  const scrollToBottom = (behavior: ScrollBehavior = "smooth") => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
  };

  useEffect(() => {
    if (responseAnchorRef.current) {
      if (activeSession.messages.some((message) => message.id === responseAnchorRef.current)) return;
      responseAnchorRef.current = null;
    }
    if (!showScrollBottom) {
      scrollToBottom("smooth");
    }
  }, [activeSession.messages, isWaitingForResponse, showScrollBottom, streamingMessageId]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distanceFromBottom > 120);
    if (distanceFromBottom <= 120) responseAnchorRef.current = null;
  };

  const handleFilesSelected = async (selectedFiles: File[]) => {
    if (isUploadingFiles || !selectedFiles.length) return;
    if (attachedFiles.length + selectedFiles.length > 10) {
      setFileError("Attach up to 10 files to one message.");
      return;
    }
    const uploadGeneration = uploadGenerationRef.current;
    setFileError("");
    setIsUploadingFiles(true);
    try {
      const form = new FormData();
      selectedFiles.forEach((file) => form.append("files", file, file.name));
      const response = await fetch("/api/files", { method: "POST", body: form });
      const result = await response.json().catch(() => null) as { files?: UploadedChatFile[]; error?: string } | null;
      if (!response.ok || !result?.files) throw new Error(result?.error || "The files could not be saved.");
      if (uploadGeneration !== uploadGenerationRef.current) {
        await Promise.all(result.files.map((file) => fetch(`/api/files?id=${encodeURIComponent(file.id)}`, { method: "DELETE" }).catch(() => undefined)));
        return;
      }
      setAttachedFiles((current) => [...current, ...result.files!]);
    } catch (error) {
      if (uploadGeneration === uploadGenerationRef.current) setFileError(error instanceof Error ? error.message : "The files could not be saved.");
    } finally {
      if (uploadGeneration === uploadGenerationRef.current) setIsUploadingFiles(false);
    }
  };

  const clearPendingAttachments = () => {
    uploadGenerationRef.current += 1;
    const files = attachedFiles;
    setAttachedFiles([]);
    setIsUploadingFiles(false);
    setFileError("");
    void Promise.all(files.map((file) => fetch(`/api/files?id=${encodeURIComponent(file.id)}`, { method: "DELETE" }).catch(() => undefined)));
  };

  const handleRemoveAttachedFile = (id: string) => {
    setAttachedFiles((current) => current.filter((file) => file.id !== id));
    setFileError("");
    void fetch(`/api/files?id=${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
  };

  const startRpWithCharacter = (characterId: string) => {
    const character = rpCharacters.find((item) => item.id === characterId);
    if (!character) return;
    clearPendingAttachments();
    activeChatRequestRef.current?.abort();
    activeChatRequestRef.current = null;
    stopStreamingRef.current = true;
    setStreamingMessageId(null);
    setIsWaitingForResponse(false);
    const newSession: ChatSession = {
      id: `session-${crypto.randomUUID()}`,
      title: `${character.name} · New RP`,
      updatedAt: "Just now",
      mode: "rp",
      modeIsolated: true,
      rpCharacterId: character.id,
      rpCharacterName: character.name,
      rpCharacterImageUrl: character.imageUrl,
      messages: [],
    };
    pendingRpSessionIdRef.current = newSession.id;
    setSessions((current) => [newSession, ...current]);
    setActiveSessionId(newSession.id);
    setInput("");
  };

  const handleModeChange = (mode: ChatMode) => {
    clearPendingAttachments();
    if (mode === "chess") {
      startChessGame();
      return;
    }
    activeChatRequestRef.current?.abort();
    activeChatRequestRef.current = null;
    stopStreamingRef.current = true;
    setStreamingMessageId(null);
    setIsWaitingForResponse(false);
    const existing = sessions.find((session) => session.mode === mode && session.modeIsolated === true);
    if (existing) {
      setActiveSessionId(existing.id);
      return;
    }
    const newSession: ChatSession = { id: `session-${crypto.randomUUID()}`, title: "New conversation", updatedAt: "Just now", mode, modeIsolated: true, messages: [] };
    setSessions((prev) => [newSession, ...prev]);
    setActiveSessionId(newSession.id);
    setInput("");
  };

  const handleContinueInFreshChat = () => {
    const summary = buildContextSummary(
      activeSession.messages.map((m) => ({ role: m.role, content: m.content })),
      1400,
    );
    const nextMode = activeSession.mode === "chess" ? "coding" : activeSession.mode;
    const newSession: ChatSession = {
      id: `session-${Date.now()}`,
      title: `${activeSession.title === "New conversation" ? "Continued chat" : activeSession.title.slice(0, 36)} (cont.)`,
      updatedAt: "Just now",
      mode: nextMode,
      modeIsolated: true,
      ...(nextMode === "rp" && activeSession.rpCharacterId ? { rpCharacterId: activeSession.rpCharacterId } : {}),
      messages: [],
    };
    clearPendingAttachments();
    activeChatRequestRef.current?.abort();
    activeChatRequestRef.current = null;
    stopStreamingRef.current = true;
    setStreamingMessageId(null);
    setIsWaitingForResponse(false);
    setSessions((prev) => [newSession, ...prev]);
    setActiveSessionId(newSession.id);
    setInput("");
    if (summary) {
      const handoff = `Continue smoothly from the previous conversation summary below. Keep context sharp and wait for my next instruction with a brief 1-line acknowledgment.\n\n${summary}`;
      void submitQuery(handoff, nextMode, { session: newSession, silentPrompt: true });
    }
  };

  const handleNewChat = () => {
    clearPendingAttachments();
    activeChatRequestRef.current?.abort();
    activeChatRequestRef.current = null;
    stopStreamingRef.current = true;
    setStreamingMessageId(null);
    setIsWaitingForResponse(false);

    const newSession: ChatSession = {
      id: `session-${Date.now()}`,
      title: "New conversation",
      updatedAt: "Just now",
      mode: activeSession.mode === "chess" ? "coding" : activeSession.mode,
      modeIsolated: true,
      ...(activeSession.mode === "rp" && activeSession.rpCharacterId ? { rpCharacterId: activeSession.rpCharacterId } : {}),
      messages: [],
    };
    setSessions((prev) => [newSession, ...prev]);
    setActiveSessionId(newSession.id);
    setInput("");
  };

  const handleDeleteSession = (id: string) => {
    setSessions((prev) => {
      const remaining = prev.filter((s) => s.id !== id);
      if (remaining.length === 0) return prev;
      if (activeSessionId === id) {
        setActiveSessionId(remaining[0].id);
      }
      return remaining;
    });
  };

  const streamTextIntoMessage = async (
    sessionId: string,
    messageId: string,
    fullText: string
  ) => {
    stopStreamingRef.current = false;
    responseAnchorRef.current = messageId;
    setStreamingMessageId(messageId);
    requestAnimationFrame(() => {
      const container = scrollContainerRef.current;
      const message = document.getElementById(`chat-message-${messageId}`);
      if (!container || !message) return;
      const top = message.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - 12;
      container.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    });

    const tokens = fullText.match(/\S+\s*/g) ?? [fullText];
    const delayMs = tokens.length > 90 ? 16 : 26;

    let accumulated = "";
    for (let i = 0; i < tokens.length; i++) {
      if (stopStreamingRef.current) break;

      accumulated += tokens[i];
      const snapshot = accumulated;

      setSessions((prev) =>
        prev.map((session) =>
          session.id === sessionId
            ? {
                ...session,
                messages: session.messages.map((m) =>
                  m.id === messageId ? { ...m, content: snapshot } : m
                ),
              }
            : session
        )
      );

      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    setStreamingMessageId(null);
  };

  const updateChessBoard = (sessionId: string, gameId: string, update: (board: SkillGuiArtifact) => SkillGuiArtifact) => {
    setSessions((prev) => prev.map((session) => session.id !== sessionId ? session : {
      ...session,
      messages: session.messages.map((message) => ({
        ...message,
        skillArtifacts: message.skillArtifacts?.map((artifact) => artifact.kind === "chess_board" && artifact.gameId === gameId ? update(artifact) : artifact),
      })),
    }));
  };

  const applyAgentEvent = (sessionId: string, messageId: string, event: ChatStreamEvent) => {
    if (event.type === "task_state") {
      setSessions((prev) => prev.map((session) => session.id !== sessionId ? session : {
        ...session,
        taskState: { status: event.status, updatedAt: new Date().toISOString(), detail: event.detail },
      }));
      return;
    }
    if (event.type === "permission_request") {
      setSessions((prev) => prev.map((session) => session.id !== sessionId ? session : {
        ...session,
        messages: session.messages.map((message) => message.id !== messageId ? message : {
          ...message,
          skillArtifacts: [...(message.skillArtifacts ?? []), { kind: "permission_request", permissionId: event.id, label: event.title, action: event.action, commandOrPath: event.commandOrPath, risk: event.risk, scope: event.scope }],
        }),
      }));
      return;
    }
    if (event.type === "vision_action") {
      if (event.action === "open") {
        openNonceRef.current += 1;
        setVisionOpenRequest({
          searchId: event.searchId,
          resultId: event.resultId,
          index: event.index,
          nonce: openNonceRef.current,
        });
      } else if (event.action === "save" || event.action === "reject") {
        setSessions((prev) => prev.map((session) => session.id !== sessionId ? session : {
          ...session,
          messages: session.messages.map((message) => {
            if (!message.searches?.length) return message;
            return {
              ...message,
              searches: message.searches.map((search) => {
                if (search.kind !== "images" || (search.searchId && search.searchId !== event.searchId)) return search;
                if (event.action === "save") {
                  const savedIds = [...new Set([...(search.savedIds ?? []), event.resultId])];
                  return { ...search, savedIds };
                }
                return {
                  ...search,
                  results: search.results.filter((item) => item.id !== event.resultId),
                };
              }),
            };
          }),
        }));
      }
      return;
    }
    if (event.type === "skill_artifact" && event.artifact.kind === "chess_move") {
      const { gameId, fen, uciMove } = event.artifact;
      if (!gameId || !fen || !uciMove) return;
      setSessions((prev) => prev.map((session) => session.id !== sessionId ? session : {
        ...session,
        messages: session.messages.map((message) => ({
          ...message,
          skillArtifacts: message.skillArtifacts?.map((artifact) => {
            if (artifact.kind !== "chess_board" || artifact.gameId !== gameId || artifact.fen !== fen) return artifact;
            try {
              return { ...artifact, fen: playUci(fen, uciMove), moves: [...(artifact.moves ?? []), uciMove] };
            } catch {
              return artifact;
            }
          }),
        })),
      }));
      return;
    }
    setSessions((prev) => prev.map((session) => session.id !== sessionId ? session : {
      ...session,
      messages: session.messages.map((message) => {
        if (message.id !== messageId) return message;
        if (event.type === "status") return { ...message, activityStatus: event.message };
        if (event.type === "assistant_progress") {
          const progressMessages = [...(message.progressMessages ?? []), event.message].slice(-4);
          const activityFeed = [...(message.activityFeed ?? []), { id: `progress-${crypto.randomUUID()}`, kind: "progress" as const, label: event.message }].slice(-16);
          return { ...message, progressMessages, activityFeed };
        }
        if (event.type === "skill_artifact") {
          const skillArtifacts = [...(message.skillArtifacts ?? []), event.artifact].slice(-40);
          return { ...message, skillArtifacts };
        }
        if (event.type === "tool_start") {
          const activity = message.activity ?? [];
          const activityFeed = [...(message.activityFeed ?? []).filter((item) => item.id !== event.id), { id: event.id, kind: "tool" as const, tool: event.tool, label: event.label, status: "running" as const, startedAt: Date.now() }].slice(-16);
          return { ...message, activityStatus: event.label, activity, activityFeed };
        }
        if (event.type === "tool_result") {
          const activityFeed = [...(message.activityFeed ?? [])];
          const feedIndex = activityFeed.findIndex((item) => item.id === event.id);
          const previous = feedIndex >= 0 ? activityFeed[feedIndex] : undefined;
          const nextFeedItem = { id: event.id, kind: "tool" as const, tool: event.tool, label: event.label, status: event.status, startedAt: previous?.startedAt, elapsedMs: previous?.startedAt ? Math.max(0, Date.now() - previous.startedAt) : undefined };
          if (feedIndex >= 0) activityFeed[feedIndex] = nextFeedItem;
          else activityFeed.push(nextFeedItem);
          const searches = event.search ? [...(message.searches ?? []).filter((item) => item.query !== event.search?.query || item.kind !== event.search?.kind), event.search] : message.searches;
          return { ...message, activityStatus: event.label, activityFeed: activityFeed.slice(-16), searches };
        }
        return message;
      }),
    }));
  };

  const submitQuery = async (rawQuery: string, overrideMode?: ChatMode, options: SubmitOptions = {}) => {
    const filesForMessage = attachedFiles;
    const typedQuery = rawQuery.trim();
    if ((!typedQuery && filesForMessage.length === 0) || isWaitingForResponse || streamingMessageId) return;
    const userQuery = typedQuery || `Please review the attached ${filesForMessage.length === 1 ? "file" : "files"}.`;
    responseAnchorRef.current = null;

    const targetSession: ChatSession = options.session ?? (activeSession.modeIsolated === false
      ? { id: `session-${crypto.randomUUID()}`, title: "New conversation", updatedAt: "Just now", mode: activeSession.mode, modeIsolated: true, messages: [] }
      : activeSession);
    const targetSessionId = targetSession.id;
    const modeForReply: ChatMode = overrideMode ?? targetSession.mode;
    const activeBoard = lastChessBoard(targetSession);
    const modelContext = options.modelContext ?? (activeBoard && activeBoard.active !== false ? chessModelContext(activeBoard, false) : undefined);
    const isFirstUserMessage = targetSession.messages.every((m) => m.role !== "user");
    const conversationTitle = isFirstUserMessage
      ? userQuery.length > 36 ? `${userQuery.slice(0, 36)}...` : userQuery
      : targetSession.title;
    const allowCrossModeForMessage = allowCrossModeContext;
    setAllowCrossModeContext(false);
    setAttachedFiles([]);
    setFileError("");
    if (targetSession.id !== activeSession.id) setActiveSessionId(targetSession.id);
    setInput("");
    setShowScrollBottom(false);

    const userMessage: Message = {
      id: `user-${Date.now()}`,
      role: "user",
      content: userQuery,
      timestamp: formatTime(),
      modelContext,
      hideInChessRoom: options.hideUserInChessRoom,
      internal: options.silentPrompt,
      skillArtifacts: filesForMessage.map((file) => ({
        kind: "file",
        fileId: file.id,
        url: file.url,
        label: file.filename,
        filename: file.filename,
        mimeType: file.mimeType,
        size: file.size,
        description: formatAttachedFileSize(file.size),
      })),
    };
    const assistantMsgId = `assistant-${Date.now()}`;
    const placeholderMessage: Message = {
      id: assistantMsgId,
      role: "assistant",
      content: "",
      timestamp: formatTime(),
      mode: modeForReply,
      activityStatus: "Dione is thinking…",
      activity: [],
      searches: [],
    };

    setSessions((prev) =>
      prev.some((session) => session.id === targetSessionId) ? prev.map((session) => {
        if (session.id !== targetSessionId) return session;
        return {
          ...session,
          mode: session.mode,
          modeIsolated: true,
          taskState: { status: "running", updatedAt: new Date().toISOString(), detail: "Dione is working" },
          title: conversationTitle,
          updatedAt: "Just now",
          messages: [...session.messages, userMessage, placeholderMessage],
        };
      }) : [{ ...targetSession, mode: modeForReply, title: conversationTitle, messages: [userMessage, placeholderMessage] }, ...prev]
    );

    setIsWaitingForResponse(true);
    const requestController = new AbortController();
    activeChatRequestRef.current = requestController;

    try {
      // Tool activity and search results arrive while the model works.
      const fullResponse = await ai(userQuery, modeForReply, {
        id: targetSessionId,
        title: conversationTitle,
        rpCharacterId: targetSession.rpCharacterId,
      }, allowCrossModeForMessage, (event) => applyAgentEvent(targetSessionId, assistantMsgId, event), modelContext, options.silentPrompt, filesForMessage, requestController.signal);
      setIsWaitingForResponse(false);
      setSessions((prev) =>
        prev.map((session) =>
          session.id === targetSessionId
            ? { ...session, messages: session.messages.map((message) => message.id === assistantMsgId ? { ...message, activityStatus: undefined } : message) }
            : session
        )
      );

      await streamTextIntoMessage(targetSessionId, assistantMsgId, fullResponse);
      setSessions((prev) => prev.map((session) => session.id !== targetSessionId ? session : {
        ...session,
        messages: session.messages.map((message) => message.id !== assistantMsgId ? message : {
          ...message,
          skillArtifacts: message.skillArtifacts?.map((artifact) => artifact.kind === "chess_board" ? { ...artifact, waitingForHina: false } : artifact),
        }),
      }));
      if (options.gameId) updateChessBoard(targetSessionId, options.gameId, (board) => ({ ...board, waitingForHina: false }));
      if (settings.autoSpeak) void speakText(fullResponse, settings).catch(() => {});
    } catch (err) {
      setStreamingMessageId(null);
      if (options.gameId) updateChessBoard(targetSessionId, options.gameId, (board) => ({ ...board, waitingForHina: false }));
      if (requestController.signal.aborted) {
        setSessions((prev) => prev.map((session) => session.id !== targetSessionId ? session : {
          ...session,
          taskState: { status: "interrupted", updatedAt: new Date().toISOString(), detail: "Stopped. Continue to resume from saved workspace files." },
          messages: session.messages.map((message) => message.id === assistantMsgId ? { ...message, content: "Stopped by you.", activityStatus: undefined } : message),
        }));
        return;
      }
      const errText = err instanceof Error ? err.message : "Something went wrong. Please try again.";
      setSessions((prev) =>
        prev.map((session) =>
          session.id === targetSessionId
            ? { ...session, taskState: { status: "interrupted", updatedAt: new Date().toISOString(), detail: errText }, messages: session.messages.map((message) => message.id === assistantMsgId ? { ...message, content: errText, activityStatus: undefined } : message) }
            : session
        )
      );
    } finally {
      if (activeChatRequestRef.current === requestController) {
        activeChatRequestRef.current = null;
        setIsWaitingForResponse(false);
      }
    }
  };

  const handleRegenerateLast = async () => {
    if (isWaitingForResponse || streamingMessageId) return;
    const lastUserMessage = [...activeSession.messages]
      .reverse()
      .find((m) => m.role === "user");
    if (!lastUserMessage) return;

    const targetSessionId = activeSession.id;
    const modeForReply = activeSession.mode;
    const lastUserFiles: UploadedChatFile[] = (lastUserMessage.skillArtifacts ?? []).flatMap((artifact) => {
      if (artifact.kind !== "file" || !artifact.fileId || !artifact.url) return [];
      return [{ id: artifact.fileId, filename: artifact.filename || artifact.label || "upload", size: artifact.size ?? 0, mimeType: artifact.mimeType || "application/octet-stream", url: artifact.url }];
    });
    setIsWaitingForResponse(true);
    const requestController = new AbortController();
    activeChatRequestRef.current = requestController;

    try {
      const fullResponse = await ai(lastUserMessage.content, modeForReply, {
        id: targetSessionId,
        title: activeSession.title,
        regenerate: true,
      }, false, undefined, lastUserMessage.modelContext ?? (modeForReply === "chess" && lastChessBoard(activeSession) ? chessModelContext(lastChessBoard(activeSession)!, false) : undefined), false, lastUserFiles, requestController.signal);
      setIsWaitingForResponse(false);

      const assistantMsgId = `assistant-${Date.now()}`;
      const placeholder: Message = {
        id: assistantMsgId,
        role: "assistant",
        content: "",
        timestamp: formatTime(),
        mode: modeForReply,
      };

      setSessions((prev) =>
        prev.map((session) =>
          session.id === targetSessionId
            ? { ...session, messages: [...session.messages, placeholder] }
            : session
        )
      );

      await streamTextIntoMessage(targetSessionId, assistantMsgId, fullResponse);
    } catch {
      setStreamingMessageId(null);
    } finally {
      if (activeChatRequestRef.current === requestController) {
        activeChatRequestRef.current = null;
        setIsWaitingForResponse(false);
      }
    }
  };

  const handleStopStreaming = () => {
    stopStreamingRef.current = true;
    activeChatRequestRef.current?.abort();
    activeChatRequestRef.current = null;
    setIsWaitingForResponse(false);
    setStreamingMessageId(null);
    setSessions((prev) => prev.map((session) => session.id !== activeSession.id ? session : {
      ...session,
      taskState: { status: "interrupted", updatedAt: new Date().toISOString(), detail: "Stopped. Continue to resume from saved workspace files." },
    }));
  };

  const handleContinueTask = () => {
    if (activeSession.taskState?.status !== "interrupted") return;
    void submitQuery("Continue the previous task from the saved workspace. Inspect the current files and command logs first, keep completed work, and continue only unfinished steps. Verify the requested result and call task_done as your final tool call.", activeSession.mode, { session: activeSession });
  };

  const startChessGameInSession = (session: ChatSession) => {
    if (isWaitingForResponse || isChessEngineBusy || streamingMessageId) return;
    const previousBoard = lastChessBoard(session);
    if (previousBoard?.active && previousBoard.gameId) {
      stoppedGamesRef.current.add(previousBoard.gameId);
      updateChessBoard(session.id, previousBoard.gameId, (board) => ({ ...board, active: false, waitingForHina: false, gameStatus: "stopped", summary: "A new game replaced this board." }));
    }
    const gameId = `chess-${crypto.randomUUID()}`;
    const modelContext = [
      "[HINA CHESS START]",
      `game_id: ${gameId}`,
      "mood: relaxed",
      "skill_level: 8/20",
      "Create the board by calling chess.start_game with these exact values. Then greet me briefly in Dione's natural voice and invite my first move.",
    ].join("\n");
    stoppedGamesRef.current.delete(gameId);
    void submitQuery("Let's play chess.", session.mode, { session, modelContext, gameId });
  };

  const startChessGame = () => startChessGameInSession(activeSession);

  const startInlineChessGame = (sessionId: string) => {
    const session = sessions.find((item) => item.id === sessionId) ?? activeSession;
    startChessGameInSession(session);
  };

  useEffect(() => {
    const onPcCommandDone = (ev: Event) => {
      const detail = (ev as CustomEvent<{ command?: string; denied?: boolean; exitCode?: number; stdout?: string; stderr?: string; error?: string }>).detail;
      if (!detail?.command) return;
      const summary = detail.denied
        ? `The user DENIED the host PC command: \`${detail.command}\`. Acknowledge briefly and suggest a safer alternative if relevant.`
        : `The user ALLOWED and executed the host PC command: \`${detail.command}\` (exit ${detail.exitCode ?? 0}).\nSTDOUT:\n${(detail.stdout || "(empty)").slice(0, 4000)}\nSTDERR:\n${(detail.stderr || detail.error || "(empty)").slice(0, 1000)}\nNow continue the task and answer concisely based on this real output.`;
      void submitQuery(summary, activeSession.mode, { session: activeSession, silentPrompt: true });
    };
    window.addEventListener("hina:pc-command-done", onPcCommandDone);
    return () => window.removeEventListener("hina:pc-command-done", onPcCommandDone);
  }, [activeSession]);

  const askHinaAboutChessMoment = (sessionId: string, board: SkillGuiArtifact, moments: string[]) => {
    if (!moments.length) return;
    const session = sessions.find((item) => item.id === sessionId) ?? activeSession;
    const prompt = `A notable moment just happened in our chess game: ${moments.join(", ")}. React briefly to the current position in your natural chat voice. Do not make another move.`;
    void submitQuery(prompt, session.mode, { session, modelContext: chessModelContext(board, false), hideUserInChessRoom: true, silentPrompt: true });
  };

  const runStockfishReply = async (sessionId: string, board: SkillGuiArtifact, previousEvaluation?: string, moments: string[] = []) => {
    if (!board.gameId || !board.fen) return;
    setIsChessEngineBusy(true);
    updateChessBoard(sessionId, board.gameId, (current) => current.active === false ? current : { ...current, waitingForHina: true, engineError: "" });
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "chess_move",
          conversationId: sessionId,
          gameId: board.gameId,
          fen: board.fenBeforePending || board.fen,
          moveUci: board.pendingUserMove || board.moves?.[board.moves.length - 1],
          moves: board.pendingUserMove ? (board.moves ?? []).slice(0, -1) : board.moves ?? [],
          mood: board.mood ?? "relaxed",
          skillLevel: board.skillLevel ?? 8,
        }),
      });
      const result = await response.json() as { ok?: boolean; valid?: boolean; error?: string; move?: string; engine_move?: string; evaluation?: string; fen?: string; moves?: string[]; status?: string };
      if (result.valid === false) {
        updateChessBoard(sessionId, board.gameId, (current) => ({
          ...current,
          fen: board.fenBeforePending || board.fen || current.fen,
          moves: board.pendingUserMove ? (board.moves ?? []).slice(0, -1) : current.moves,
          pendingUserMove: undefined,
          fenBeforePending: undefined,
          waitingForHina: false,
          engineError: result.error || "That move isn't legal in the current position.",
        }));
        setIsChessEngineBusy(false);
        return;
      }
      if (!response.ok || !result.ok || !result.fen) throw new Error(result.error || "Stockfish could not return a move.");
      if (stoppedGamesRef.current.has(board.gameId)) return;
      const nextFen = result.fen;
      const moves = result.moves ?? [...(board.moves ?? []), ...(result.engine_move ? [result.engine_move] : [])];
      const finalStatus = gameStatus(nextFen);
      const nextBoard: SkillGuiArtifact = { ...board, fen: nextFen, moves, evaluation: result.evaluation, waitingForHina: false, engineError: "", active: true, gameStatus: result.status ?? finalStatus, pendingUserMove: undefined, fenBeforePending: undefined };
      updateChessBoard(sessionId, board.gameId, (current) => current.active === false ? current : nextBoard);

      const notable = [...moments];
      if (result.engine_move && isCapture(board.fen, result.engine_move)) notable.push("Dione captured a piece");
      if (finalStatus === "Check") notable.push("Dione gave check");
      if (finalStatus === "Checkmate" || finalStatus.startsWith("Draw")) notable.push(finalStatus.toLowerCase());
      if (moves.length === 20) notable.push("the opening transitioned into the middlegame");
      const oldCp = evaluationCentipawns(previousEvaluation);
      const newCp = evaluationCentipawns(result.evaluation);
      if (oldCp !== null && newCp !== null && Math.abs(newCp - oldCp) >= 150) notable.push(`the evaluation swung to ${result.evaluation}`);
      setIsChessEngineBusy(false);
      askHinaAboutChessMoment(sessionId, nextBoard, [...new Set(notable)]);
    } catch (error) {
      setIsChessEngineBusy(false);
      if (stoppedGamesRef.current.has(board.gameId)) return;
      const message = error instanceof Error ? error.message : "Stockfish could not return a move.";
      updateChessBoard(sessionId, board.gameId, (current) => current.active === false ? current : { ...current, waitingForHina: false, engineError: message });
    }
  };

  const handleChessMove = (sessionId: string, board: SkillGuiArtifact, nextFen: string, move: string, mood: string, level: number) => {
    if (isWaitingForResponse || isChessEngineBusy || streamingMessageId || !board.gameId) return;
    const history = [...(board.moves ?? []), move];
    const statusAfterUser = gameStatus(nextFen);
    const playerMoveNotables = isCapture(board.fen ?? "", move) ? ["you captured a piece"] : [];
    if (statusAfterUser === "Check") playerMoveNotables.push("you gave check");
    if (statusAfterUser === "Checkmate" || statusAfterUser.startsWith("Draw")) playerMoveNotables.push(statusAfterUser.toLowerCase());
    const afterUser: SkillGuiArtifact = { ...board, fen: nextFen, moves: history, mood, skillLevel: level, waitingForHina: true, engineError: "", active: true, pendingUserMove: move, fenBeforePending: board.fen };
    updateChessBoard(sessionId, board.gameId, () => afterUser);
    void runStockfishReply(sessionId, afterUser, board.evaluation, playerMoveNotables);
  };

  const handleChessSettingsChange = (sessionId: string, board: SkillGuiArtifact, mood: string, level: number) => {
    if (!board.gameId) return;
    updateChessBoard(sessionId, board.gameId, (current) => ({ ...current, mood, skillLevel: level }));
    void fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "chess_state", conversationId: sessionId, gameId: board.gameId, mood, skillLevel: level }) });
  };

  const handleRetryChessMove = (sessionId: string, board: SkillGuiArtifact) => {
    if (isWaitingForResponse || isChessEngineBusy || streamingMessageId) return;
    if (!board.pendingUserMove || !board.fenBeforePending) return;
    void runStockfishReply(sessionId, { ...board, engineError: "" }, board.evaluation);
  };

  const stopChessGame = (sessionId: string, board: SkillGuiArtifact, resigned = false) => {
    if (!board.gameId) return;
    stoppedGamesRef.current.add(board.gameId);
    let status = "Game stopped";
    try { status = gameStatus(board.fen ?? ""); } catch { /* Keep the stop label. */ }
    const allMoves = sanHistory(board.moves ?? []);
    const moveList = allMoves.length > 14 ? `… ${allMoves.slice(-14).join(" ")}` : allMoves.join(" ") || "no moves";
    const material = board.fen ? chessMaterial(board.fen) : 0;
    const edge = material > 0 ? `White had a ${material}-point material edge.` : material < 0 ? `Black had a ${Math.abs(material)}-point material edge.` : "Material was even.";
    const moveCount = allMoves.length;
    const summary = `${resigned ? "You resigned" : "Chess game stopped"}. Final position: ${status}. ${moveCount} half-moves: ${moveList}. ${edge} Stockfish evaluation: ${board.evaluation || "not available"}.`;
    updateChessBoard(sessionId, board.gameId, (current) => ({ ...current, active: false, waitingForHina: false, engineError: "", gameStatus: "stopped", summary }));
    setIsChessEngineBusy(false);
    const session = sessions.find((item) => item.id === sessionId) ?? activeSession;
    const summaryMessage: Message = { id: `chess-summary-${board.gameId}`, role: "assistant", content: summary, timestamp: formatTime(), mode: session.mode };
    setSessions((prev) => prev.map((item) => item.id !== sessionId || item.messages.some((message) => message.id === summaryMessage.id) ? item : { ...item, messages: [...item.messages, summaryMessage] }));
    void fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "chess_summary", conversationId: sessionId, title: session.title, summary }),
    }).catch(() => {});
  };

  const handleEditUserMessage = (messageId: string, nextContent: string) => {
    if (isWaitingForResponse || streamingMessageId) return;
    const targetIndex = activeSession.messages.findIndex((m) => m.id === messageId && m.role === "user");
    if (targetIndex < 0) return;
    const trimmedMessages = activeSession.messages.slice(0, targetIndex);
    const updatedSession: ChatSession = { ...activeSession, messages: trimmedMessages };
    setSessions((prev) => prev.map((s) => (s.id === activeSession.id ? updatedSession : s)));
    submitQuery(nextContent, activeSession.mode, { session: updatedSession });
  };

  const handleComposerSend = (rawValue: string) => {
    const value = rawValue.trim();
    if (isChessRoom && currentBoard && /^(?:stop|stop chess|quit chess|quit game|end game|close board)$/i.test(value)) {
      setInput("");
      stopChessGame(activeSession.id, currentBoard);
      return;
    }
    if (isChessRoom && currentBoard && /^(?:resign|resign chess)$/i.test(value)) {
      setInput("");
      stopChessGame(activeSession.id, currentBoard, true);
      return;
    }
    if (value === "/chess") return startChessGame();
    if (value === "/voice") { setInput(""); router.push("/call/voice"); return; }
    if (value === "/search") { setInput(""); setSearchOpen(true); return; }
    if (value === "/new") { handleNewChat(); return; }
    if (value === "/help") { setInput("/"); return; }
    const modeCommand = value.match(/^\/mode\s+(rp|coding|agentic|live)$/);
    if (modeCommand) { setInput(""); handleModeChange(modeCommand[1] as ChatMode); return; }
    submitQuery(value);
  };

  const currentSkills = skills.filter((skill) => skill.mode === "all" || skill.mode === activeSession.mode);
  const composerCommands: ComposerCommand[] = [
    { id: "chess", label: "Play chess with Dione", description: "Start an interactive Stockfish game in this chat.", value: "/chess", category: "command" },
    { id: "search", label: "Search the web or images", description: "Open Dione’s search panel.", value: "/search", category: "command" },
    { id: "voice", label: "Start a voice call", description: "Talk with Dione using your microphone.", value: "/voice", category: "command" },
    { id: "new", label: "Start a new chat", description: "Create a clean conversation in this mode.", value: "/new", category: "command" },
    { id: "help", label: "Show all commands", description: "Open this list of commands and available skills.", value: "/help", category: "command" },
    ...CHAT_MODES.filter((mode) => mode.id !== "chess").map((mode) => ({ id: `mode-${mode.id}`, label: `Switch to ${mode.label}`, description: mode.description, value: `/mode ${mode.id}`, category: "command" as const })),
    ...currentSkills.map((skill) => ({ id: skill.id, label: skill.name, description: skill.functions[0]?.description || skill.description, value: `Use the ${skill.id} skill to `, category: "skill" as const })),
  ];

  const lastReply = [...activeSession.messages].reverse().find((message) => message.role === "assistant" && message.content.trim());
  const canSuggest = Boolean(lastReply && activeSession.messages[activeSession.messages.length - 1]?.id === lastReply.id && !isWaitingForResponse && !streamingMessageId);
  const suggestions = !canSuggest || !lastReply ? [] : currentBoard && currentBoard.active !== false && !isFinishedChessGame(currentBoard)
    ? ["Talk through my last move", "Give me a hint", "What are you planning?"]
    : lastReply.searches?.some((search) => search.kind === "images")
      ? ["Find more like these", "Try a different style", "Show the best source"]
      : /```|\b(code|function|bug|error|typescript|python)\b/i.test(lastReply.content)
        ? ["Walk me through this", "Show a smaller example", "What should I test next?"]
        : lastReply.searches?.length
          ? ["Compare the sources", "Go deeper on this", "What changed most recently?"]
          : activeSession.mode === "rp" ? ["Stay close", "Ask how she feels", "Change the scene"] : ["Go a little deeper", "Show me an example", "What should I try next?"];

  const rpCharacterPicker = <label className="hina-chip inline-flex h-8 items-center gap-2 rounded-xl px-2.5 text-xs font-medium">
    <Sparkles className="h-3.5 w-3.5 shrink-0" />
    <span className="sr-only">RP character</span>
    <select aria-label="Choose RP character" value={activeSession.rpCharacterId ?? ""} onChange={(event) => startRpWithCharacter(event.target.value)} className="max-w-40 bg-transparent font-medium outline-none">
      {!activeSession.rpCharacterId && <option value="" disabled>Choose character</option>}
      {activeSession.rpCharacterId && !rpCharacters.some((character) => character.id === activeSession.rpCharacterId) && <option value={activeSession.rpCharacterId}>{activeSession.rpCharacterName || "Current character"}</option>}
      {rpCharacters.map((character) => <option key={character.id} value={character.id}>{character.name}</option>)}
    </select>
  </label>;

  const ctxChars = activeSession.messages.reduce((sum, m) => sum + (m.content?.length ?? 0), 0);
  const ctxLimit = activeSession.mode === "rp" ? 24000 : 12000;
  const ctxPct = Math.min(100, Math.round((ctxChars / ctxLimit) * 100));
  const ctxTone = ctxPct >= 80 ? "bg-rose-400" : ctxPct >= 50 ? "bg-amber-400" : "bg-violet-400";
  const contextPill = activeSession.messages.length >= 2 ? (
    <div className="mb-1.5 flex justify-center px-4">
      <div className="inline-flex items-center gap-2.5 rounded-full border border-white/[0.08] bg-[#141418]/80 px-2.5 py-1 text-[10.5px] text-zinc-400 shadow-lg shadow-black/20 backdrop-blur-md">
        <span className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-zinc-500">Ctx</span>
        <div className="h-1 w-14 overflow-hidden rounded-full bg-white/[0.08]">
          <div
            className={`h-full rounded-full transition-all duration-300 ${ctxTone}`}
            style={{ width: `${Math.max(4, ctxPct)}%` }}
          />
        </div>
        <span className="tabular-nums text-zinc-300">
          {ctxPct}% <span className="text-zinc-600">·</span> {activeSession.messages.length} msgs
        </span>
        <button
          type="button"
          onClick={handleContinueInFreshChat}
          className="rounded-full border border-violet-400/30 bg-violet-500/15 px-2 py-0.5 text-[10px] font-medium text-violet-200 transition hover:bg-violet-500/30"
        >
          Fresh chat
        </button>
      </div>
    </div>
  ) : null;

  const ctxFull = ctxPct >= 100;
  const chatComposer = ctxFull ? (
    <div className="rounded-2xl border border-rose-400/35 bg-rose-500/[0.08] px-4 py-3.5 text-center backdrop-blur-xl shadow-[0_0_24px_rgba(244,63,94,0.10)]">
      <p className="text-xs font-semibold text-rose-100">Context window full (100% · {activeSession.messages.length} msgs)</p>
      <p className="mt-1 text-[11px] text-zinc-300">This chat is locked to prevent drift and hallucinations. Your long-term memories stay saved.</p>
      <button
        type="button"
        onClick={handleContinueInFreshChat}
        className="mt-3 inline-flex items-center gap-2 rounded-xl bg-violet-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-violet-400"
      >
        Continue in new chat with summary
      </button>
    </div>
  ) : <>{contextPill}<ChatInput
    value={input}
    onChange={setInput}
    onSend={() => handleComposerSend(input)}
    onStop={handleStopStreaming}
    isBusy={isWaitingForResponse || isChessEngineBusy || Boolean(streamingMessageId)}
    isStreaming={isWaitingForResponse || Boolean(streamingMessageId)}
    activeMode={activeSession.mode === "chess" ? "rp" : activeSession.mode}
    allowCrossModeContext={allowCrossModeContext}
    onCrossModeContextChange={setAllowCrossModeContext}
    commands={composerCommands}
    suggestions={isChessRoom ? [] : suggestions}
    onSuggestionSelect={(suggestion) => submitQuery(suggestion)}
    files={attachedFiles}
    isUploadingFiles={isUploadingFiles}
    fileError={fileError}
    onFilesSelected={handleFilesSelected}
    onRemoveFile={handleRemoveAttachedFile}
    placeholder={
      hasPendingInteractivePrompt
        ? "Answer the interactive prompt above to continue…"
        : isChessRoom
          ? "Talk to Dione about the position…"
          : undefined
    }
    disabled={hasPendingInteractivePrompt}
    compact={isChessRoom}
  /></>;

  return (
    <div className="flex h-dvh min-h-0 w-full overflow-hidden bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <ChatSidebar
        sessions={sessions}
        activeSessionId={activeSession.id}
        mobileOpen={mobileSidebarOpen}
        desktopOpen={desktopSidebarOpen}
        isDark={isDark}
        hasApiKey={settings.apiKey.trim().length > 0}
        user={user}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onSelectSession={(id) => {
          clearPendingAttachments();
          stopStreamingRef.current = true;
          setStreamingMessageId(null);
          setIsWaitingForResponse(false);
          setActiveSessionId(id);
        }}
        onNewChat={handleNewChat}
        onDeleteSession={handleDeleteSession}
        historyError={historyLoadError}
        onRetryHistory={() => setHistoryRetryToken((value) => value + 1)}
        onToggleTheme={toggleTheme}
        onOpenSettings={() => router.push("/settings")}
        onLogout={handleLogout}
      />

      {/* Main chat column */}
      <div className="hina-canvas flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top bar */}
        <header className="z-20 flex shrink-0 flex-col border-b border-zinc-200/70 bg-white/90 backdrop-blur-md dark:border-white/[0.06] dark:bg-[#131314]/90">
          <div className="flex h-11 items-center justify-between gap-2 px-3 sm:px-4">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setMobileSidebarOpen(true)}
                aria-label="Open sidebar"
                className="rounded-xl p-2 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800 transition-colors lg:hidden"
              >
                <Menu className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => setDesktopSidebarOpen((prev) => !prev)}
                aria-label="Toggle sidebar"
                className="hidden rounded-xl p-2 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800 transition-colors lg:inline-flex"
              >
                <PanelLeft className="h-5 w-5" />
              </button>

              {/* Compact mode dropdown (visible on both mobile & desktop) */}
              <div className="flex items-center gap-1.5">
                {activeSession.mode === "chess" ? <span className="text-xs text-zinc-500">Dione’s conversation</span> : <ModeSelector selectedMode={activeSession.mode} onSelect={handleModeChange} />}
              </div>
              {activeSession.mode === "rp" && <div className="hidden sm:block">{rpCharacterPicker}</div>}
            </div>

            <div className="relative flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setDownloadsOpen(true)}
                aria-label="Open downloads library"
                title="Downloads Library"
                className="hina-chip inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium"
              >
                <Download className="h-4 w-4 opacity-80" />
                <span className="hidden md:inline">Downloads</span>
              </button>
              <button
                type="button"
                onClick={() => setWorkspaceOpen((open) => !open)}
                aria-expanded={workspaceOpen}
                aria-label="Toggle workspace"
                title="Workspace"
                className="hina-chip inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium"
              >
                <FolderOpen className="h-4 w-4 opacity-80" />
                <span className="hidden md:inline">Workspace</span>
                {workspaceCount > 0 && (
                  <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] tabular-nums">
                    {workspaceCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setHeaderMenuOpen((open) => !open)}
                aria-expanded={headerMenuOpen}
                aria-label="More tools"
                title="More tools"
                className="hina-chip relative inline-flex h-8 w-8 items-center justify-center rounded-xl"
              >
                <MoreHorizontal className="h-4 w-4" />
                {settings.apiKey.trim().length > 0 && (
                  <span
                    className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-emerald-400"
                    aria-hidden="true"
                  />
                )}
              </button>

              {headerMenuOpen && (
                <>
                  <button
                    type="button"
                    aria-label="Close menu"
                    onClick={() => setHeaderMenuOpen(false)}
                    className="fixed inset-0 z-40 cursor-default"
                  />
                  <div className="hina-glass-surface absolute right-0 top-10 z-50 w-52 overflow-hidden rounded-2xl p-1.5">
                    <button
                      type="button"
                      onClick={() => { setHeaderMenuOpen(false); setSearchOpen(true); }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <Search className="h-3.5 w-3.5 opacity-75" />
                      <span>Search web &amp; images</span>
                    </button>
                    <Link
                      href="/call/voice"
                      onClick={() => setHeaderMenuOpen(false)}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <AudioLines className="h-3.5 w-3.5 opacity-75" />
                      <span>Voice call</span>
                    </Link>
                    <Link
                      href="/skills"
                      onClick={() => setHeaderMenuOpen(false)}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <Code2 className="h-3.5 w-3.5 opacity-75" />
                      <span>Skill Lab</span>
                    </Link>
                    <Link
                      href="/rp"
                      onClick={() => setHeaderMenuOpen(false)}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <Sparkles className="h-3.5 w-3.5 opacity-75" />
                      <span>Characters</span>
                    </Link>
                    <button
                      type="button"
                      onClick={() => { setHeaderMenuOpen(false); handleNewChat(); }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/10 sm:hidden"
                    >
                      <Plus className="h-3.5 w-3.5 opacity-75" />
                      <span>New chat</span>
                    </button>
                  <button
                    type="button"
                    onClick={() => { setHeaderMenuOpen(false); setPcOpen(true); }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <span>My PC (Read-Only)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setHeaderMenuOpen(false);
                      setSessions((current) => current.map((session) =>
                        session.id !== activeSessionId
                          ? session
                          : {
                              ...session,
                              updatedAt: "Just now",
                              messages: [
                                ...session.messages,
                                {
                                  id: `yt-feed-${crypto.randomUUID()}`,
                                  role: "assistant" as const,
                                  content: "",
                                  timestamp: formatTime(),
                                  mode: session.mode,
                                  skillArtifacts: [{ kind: "yt_feed" as const, feed: "recommended", label: "YouTube Recommended Feed" }],
                                },
                              ],
                            }
                      ));
                      setTimeout(() => scrollToBottom("smooth"), 50);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs text-zinc-200 transition hover:bg-white/10"
                  >
                    <span>My YouTube Feed</span>
                  </button>

                    <button
                      type="button"
                      disabled={!activeSession.messages?.length}
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        downloadChatMarkdown(activeSession as unknown as Parameters<typeof downloadChatMarkdown>[0]);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium transition-colors hover:bg-black/5 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-white/10"
                    >
                      <Download className="h-3.5 w-3.5 opacity-75" />
                      <span>Export chat (.md)</span>
                    </button>
                    <div className="my-1 h-px bg-black/10 dark:bg-white/10" />
                    <button
                      type="button"
                      onClick={() => { toggleTheme(); setHeaderMenuOpen(false); }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      {isDark ? <Sun className="h-3.5 w-3.5 opacity-75" /> : <Moon className="h-3.5 w-3.5 opacity-75" />}
                      <span>{isDark ? "Light mode" : "Dark mode"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setHeaderMenuOpen(false); router.push("/settings"); }}
                      className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <span className="flex items-center gap-2.5">
                        <Settings className="h-3.5 w-3.5 opacity-75" />
                        <span>Settings</span>
                      </span>
                      {settings.apiKey.trim().length > 0 && (
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Mobile mode switcher row */}
          {activeSession.mode !== "chess" && <div className="flex flex-wrap items-center justify-center gap-2 px-3 pb-2 sm:hidden">
            <ModeSelector selectedMode={activeSession.mode} onSelect={handleModeChange} />
            {activeSession.mode === "rp" && rpCharacterPicker}
          </div>}
        </header>

        {/* Messages viewport */}
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">

          {isChessRoom ? <ChessRoom
            board={currentBoard}
            messages={activeSession.messages}
            busy={isWaitingForResponse || isChessEngineBusy || Boolean(streamingMessageId)}
            suggestions={suggestions}
            onMove={(board, fen, move, mood, level) => handleChessMove(activeSession.id, board, fen, move, mood, level)}
            onSettingsChange={(board, mood, level) => handleChessSettingsChange(activeSession.id, board, mood, level)}
            onNewGame={() => startInlineChessGame(activeSession.id)}
            onStopGame={() => currentBoard && stopChessGame(activeSession.id, currentBoard)}
            onResign={() => currentBoard && stopChessGame(activeSession.id, currentBoard, true)}
            onRetryEngine={(board) => handleRetryChessMove(activeSession.id, board)}
            playerName={user?.name || "You"}
            composer={chatComposer}
            onSuggestion={(suggestion) => submitQuery(suggestion)}
          /> : <div className="chat-restored-enter relative min-h-0 flex-1 overflow-hidden">
            <div ref={scrollContainerRef} onScroll={handleScroll} className="h-full overflow-y-auto px-3 py-4 sm:px-6 sm:py-4 chat-scroll">
              <div className="mx-auto w-full max-w-3xl space-y-7 pb-6">
                {visibleMessages.length === 0 ? <EmptyState activeMode={activeSession.mode} onSelectMode={handleModeChange} /> : visibleMessages.map((msg, idx) => {
                  const isLastAssistant = msg.role === "assistant" && idx === visibleMessages.length - 1;
                  const isStreaming = msg.id === streamingMessageId;
                  const userPrompt = visibleMessages.slice(0, idx).reverse().find((message) => message.role === "user")?.content;
                  return <React.Fragment key={msg.id}><MessageBubble
                    message={msg}
                    assistantName={msg.role === "assistant" && activeSession.mode === "rp" ? activeRpCharacter?.name ?? activeSession.rpCharacterName : undefined}
                    assistantImageUrl={msg.role === "assistant" && activeSession.mode === "rp" ? activeRpCharacter?.imageUrl ?? activeSession.rpCharacterImageUrl : undefined}
                    conversationId={activeSession.id}
                    settings={settings}
                    userPrompt={userPrompt}
                    isStreaming={isStreaming}
                    interactiveActive={isLastAssistant && isWaitingForResponse && msg.content !== "Stopped by you."}
                    externalOpenRequest={visionOpenRequest}
                    onVisionFollowup={(prompt) => submitQuery(prompt)}
                    chessBusy={isWaitingForResponse || isChessEngineBusy || Boolean(streamingMessageId)}
                    onRegenerate={isLastAssistant ? handleRegenerateLast : undefined}
                    onContinue={isLastAssistant && activeSession.taskState?.status === "interrupted" ? handleContinueTask : undefined}
                    onEdit={msg.role === "user" && !isWaitingForResponse && !streamingMessageId ? handleEditUserMessage : undefined}
                    onChessMove={(board, fen, move, mood, level) => handleChessMove(activeSession.id, board, fen, move, mood, level)}
                    onChessSettingsChange={(board, mood, level) => handleChessSettingsChange(activeSession.id, board, mood, level)}
                    onChessNewGame={() => startInlineChessGame(activeSession.id)}
                  /></React.Fragment>;
                })}
              </div>
            </div>
          </div>}

          {/* Scroll to bottom floating pill */}
          {showScrollBottom && !isChessRoom && (
            <button
              type="button"
              onClick={() => {
                responseAnchorRef.current = null;
                setShowScrollBottom(false);
                scrollToBottom("smooth");
              }}
              aria-label="Scroll to latest message"
              className="absolute bottom-4 right-6 z-10 inline-flex items-center gap-1.5 rounded-full border border-zinc-200 dark:border-zinc-700 bg-white/95 dark:bg-zinc-900/95 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 shadow-lg backdrop-blur-sm hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-all"
            >
              <ArrowDown className="h-3.5 w-3.5" />
              <span>Latest</span>
            </button>
          )}
        </div>

        {/* Sticky bottom composer */}
        {!isChessRoom && <div className="z-20 shrink-0">{chatComposer}</div>}
      </div>

      <WorkspacePanel open={workspaceOpen} onClose={() => setWorkspaceOpen(false)} conversationId={activeSession.id} networkPolicy={settings.sandboxNetworkPolicy} onCount={setWorkspaceCount} />
      <DownloadsLibraryModal open={downloadsOpen} onClose={() => setDownloadsOpen(false)} onReopen={() => setDownloadsOpen(true)} />

      {settingsOpen && (
        <SettingsModal
          initialSettings={settings}
          onSave={handleSaveSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      <SearchPanel open={searchOpen} initialQuery={input} onClose={() => setSearchOpen(false)} />
      <PcExplorerModal open={pcOpen} onClose={() => setPcOpen(false)} onAskAbout={(prompt) => setInput(prompt)} />

      {pinnedMedia && pinnedMedia.sessionId !== activeSessionId && (
        <div className="fixed bottom-20 right-4 z-40 w-[min(360px,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-white/15 bg-[#0b0b12]/95 shadow-2xl backdrop-blur-xl">
          <div className="flex items-center justify-between border-b border-white/10 px-3 py-1.5 text-[11px] text-zinc-300">
            <span className="truncate font-medium">Playing from previous chat</span>
            <button
              type="button"
              onClick={() => setPinnedMedia(null)}
              aria-label="Close player"
              className="ml-2 rounded-md px-1.5 py-0.5 text-zinc-400 hover:bg-white/10 hover:text-white"
            >
              ×
            </button>
          </div>
          <div className="p-2">
            <LocalPlayer artifact={pinnedMedia.artifact} />
          </div>
        </div>
      )}
    </div>
  );
}
