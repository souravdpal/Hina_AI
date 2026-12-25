"use client";

import React from "react";
import {
  LogOut,
  MessageSquare,
  Moon,
  Plus,
  Settings,
  Sparkles,
  Sun,
  Trash2,
  User as UserIcon,
  X,
} from "lucide-react";
import type { AuthUser, ChatSession } from "@/interface";
import { HinaLogo } from "../brand/HinaLogo";

interface ChatSidebarProps {
  sessions: ChatSession[];
  activeSessionId: string;
  mobileOpen: boolean;
  desktopOpen: boolean;
  isDark: boolean;
  hasApiKey: boolean;
  user: AuthUser | null;
  onCloseMobile: () => void;
  onSelectSession: (id: string) => void;
  onNewChat: () => void;
  onDeleteSession: (id: string) => void;
  historyError?: string;
  onRetryHistory?: () => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onLogout: () => void;
}

export function ChatSidebar({
  sessions,
  activeSessionId,
  mobileOpen,
  desktopOpen,
  isDark,
  hasApiKey,
  user,
  onCloseMobile,
  onSelectSession,
  onNewChat,
  onDeleteSession,
  historyError,
  onRetryHistory,
  onToggleTheme,
  onOpenSettings,
  onLogout,
}: ChatSidebarProps) {
  return (
    <>
      {/* Mobile backdrop */}
      <div
        onClick={onCloseMobile}
        aria-hidden="true"
        className={`fixed inset-0 z-30 bg-black/40 backdrop-blur-xs transition-opacity lg:hidden ${
          mobileOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
      />

      {/* Sidebar panel */}
      <aside
        aria-label="Chat history sidebar"
        className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-zinc-200/80 dark:border-white/[0.07] bg-zinc-50/90 dark:bg-[#090910]/85 backdrop-blur-xl transition-all duration-200 ease-out lg:static ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        } lg:translate-x-0 ${
          desktopOpen ? "lg:w-72" : "lg:w-0 lg:overflow-hidden lg:border-r-0"
        }`}
      >
        {/* Brand + mobile close */}
        <div className="flex h-14 shrink-0 items-center justify-between px-4 border-b border-zinc-200/80 dark:border-white/[0.06]">
          <div className="flex items-center gap-2.5">
            <HinaLogo size={38} className="h-9 w-9" />
            <div>
              <p className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-white leading-none">
                Dione
              </p>
              <p className="text-[10px] uppercase tracking-[0.14em] text-zinc-500 dark:text-zinc-400 mt-1">
                Workspace
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close sidebar"
            className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:bg-zinc-800 lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* New chat button */}
        <div className="p-3">
          <button
            type="button"
            onClick={() => {
              onNewChat();
              onCloseMobile();
            }}
            className="hina-chip flex w-full items-center justify-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-medium active:scale-[0.99]"
          >
            <Plus className="h-4 w-4" />
            <span>New Chat</span>
          </button>
        </div>

        {/* Conversations list */}
        <div className="flex-1 overflow-y-auto px-2.5 pb-3 chat-scroll">
          <p className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
            Conversations
          </p>
          {historyError && <div role="alert" className="mx-2 mb-2 rounded-lg border border-amber-300/50 bg-amber-50 px-2.5 py-2 text-[11px] leading-relaxed text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200">
            <p>{historyError}</p>
            {onRetryHistory && <button type="button" onClick={onRetryHistory} className="mt-1 font-semibold underline underline-offset-2">Retry loading</button>}
          </div>}
          <div className="space-y-1">
            {sessions.map((session) => {
              const isActive = session.id === activeSessionId;
              return (
                <div
                  key={session.id}
                  className={`group relative flex items-center gap-2 rounded-xl px-2.5 py-2 transition-all ${
                    isActive
                      ? "bg-white dark:bg-violet-500/[0.14] text-zinc-900 dark:text-white shadow-sm ring-1 ring-zinc-200/80 dark:ring-violet-400/30 before:absolute before:left-1 before:top-2 before:bottom-2 before:w-0.5 before:rounded-full before:bg-violet-400"
                      : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/60 dark:hover:bg-white/[0.05] hover:text-zinc-900 dark:hover:text-zinc-100"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectSession(session.id);
                      onCloseMobile();
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <MessageSquare className="h-4 w-4 shrink-0 opacity-70" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{session.title}</p>
                      <p className="truncate text-[11px] text-zinc-400 dark:text-zinc-500">
                        {session.updatedAt}
                      </p>
                    </div>
                  </button>
                  {sessions.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteSession(session.id);
                      }}
                      aria-label={`Delete ${session.title}`}
                      className="rounded-md p-1 text-zinc-400 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 hover:bg-zinc-200 dark:hover:bg-zinc-700 hover:text-rose-500 transition-all"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer actions: Account + Settings + Theme switch */}
        <div className="border-t border-zinc-200/80 dark:border-zinc-800 p-3 space-y-2">
          {user && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-950/60 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-500/15 text-indigo-600 dark:text-indigo-400">
                  <UserIcon className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    {user.name || user.email.split("@")[0]}
                  </p>
                  <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                    {user.email}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onLogout}
                title="Sign out"
                aria-label="Sign out"
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 transition-colors shrink-0"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              onOpenSettings();
              onCloseMobile();
            }}
            className="flex w-full items-center justify-between rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950/60 px-3 py-2 text-sm text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 transition-colors"
          >
            <span className="flex items-center gap-2 font-medium">
              <Settings className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />
              Settings
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                hasApiKey
                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                  : "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  hasApiKey ? "bg-emerald-500" : "bg-zinc-400"
                }`}
              />
              {hasApiKey ? "API Ready" : "Setup"}
            </span>
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            className="flex w-full items-center justify-between rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950/60 px-3 py-2 text-sm text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 transition-colors"
          >
            <span className="flex items-center gap-2 font-medium">
              {isDark ? <Moon className="h-4 w-4 text-indigo-400" /> : <Sun className="h-4 w-4 text-amber-500" />}
              {isDark ? "Dark Mode" : "White Mode"}
            </span>
            <span className="rounded-md bg-zinc-100 dark:bg-zinc-800 px-2 py-0.5 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
              Switch
            </span>
          </button>
        </div>
      </aside>
    </>
  );
}
