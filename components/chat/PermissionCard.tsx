"use client";

import { useState } from "react";
import { Check, Loader2, ShieldAlert, ShieldCheck, ShieldX, Terminal, X } from "lucide-react";
import type { SkillGuiArtifact } from "@/interface";

type ExecResult = { exitCode?: number; stdout?: string; stderr?: string; error?: string };

export function PermissionCard({ artifact, active = true }: { artifact: SkillGuiArtifact; active?: boolean }) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ExecResult | null>(null);
  const isPcCmd = Boolean(artifact.action?.startsWith("PC command:"));
  const risk = artifact.risk ?? "medium";

  const theme = risk === "high"
    ? {
        card: "border-rose-500/45 bg-rose-500/[0.08] shadow-[0_0_24px_rgba(244,63,94,0.12)]",
        badge: "border-rose-400/50 bg-rose-500/20 text-rose-200",
        dot: "bg-rose-400",
        icon: "text-rose-400",
        allowBtn: "bg-rose-500 text-white hover:bg-rose-400",
        label: "RED · HIGH RISK",
      }
    : risk === "medium"
    ? {
        card: "border-amber-400/45 bg-amber-400/[0.07] shadow-[0_0_24px_rgba(251,191,36,0.10)]",
        badge: "border-amber-300/50 bg-amber-400/20 text-amber-100",
        dot: "bg-amber-300",
        icon: "text-amber-300",
        allowBtn: "bg-amber-400 text-zinc-950 hover:bg-amber-300",
        label: "YELLOW · CAUTION",
      }
    : {
        card: "border-white/25 bg-white/[0.05]",
        badge: "border-white/40 bg-white/15 text-white",
        dot: "bg-white",
        icon: "text-white",
        allowBtn: "bg-white text-zinc-950 hover:bg-zinc-200",
        label: "WHITE · SAFE / READ",
      };

  const respond = async (decision: "once" | "session" | "deny") => {
    if (busy || status) return;
    if (isPcCmd) {
      if (decision === "deny") {
        setStatus("Denied");
        window.dispatchEvent(new CustomEvent("hina:pc-command-done", {
          detail: { command: artifact.commandOrPath, denied: true },
        }));
        return;
      }
      setBusy(true);
      try {
        const response = await fetch("/api/pc/exec", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ command: artifact.commandOrPath, approved: true }),
        });
        const body = (await response.json()) as ExecResult & { ok?: boolean };
        setResult(body);
        if (response.ok && body.ok) {
          setStatus(body.exitCode === 0 ? "Allowed & executed" : `Executed (exit ${body.exitCode ?? 1})`);
        } else {
          setStatus(body.error || "Execution failed");
        }
        window.dispatchEvent(new CustomEvent("hina:pc-command-done", {
          detail: {
            command: artifact.commandOrPath,
            denied: false,
            exitCode: body.exitCode ?? (response.ok ? 0 : 1),
            stdout: body.stdout || "",
            stderr: body.stderr || "",
            error: body.error || "",
          },
        }));
      } catch {
        setStatus("Could not reach /api/pc/exec");
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!artifact.permissionId) return;
    setBusy(true);
    try {
      const response = await fetch("/api/permissions/respond", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: artifact.permissionId, decision }),
      });
      const body = await response.json();
      setStatus(response.ok ? (decision === "deny" ? "Denied" : decision === "once" ? "Allowed once" : "Allowed for this session") : body.error || "Approval expired");
    } catch {
      setStatus("Could not send the response");
    } finally {
      setBusy(false);
    }
  };

  const Icon = risk === "high" ? ShieldX : risk === "medium" ? ShieldAlert : ShieldCheck;

  const isClosed = !active && !status && !busy;
  return (
    <section
      aria-disabled={isClosed}
      className={`col-span-full rounded-2xl border p-4 backdrop-blur-md transition-all duration-300 ${theme.card} ${
        isClosed ? "pointer-events-none select-none opacity-45" : ""
      }`}
    >
      <div className="flex gap-3">
        <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${theme.icon}`} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {isPcCmd ? artifact.action?.replace(/^PC command:\s*/, "Host command: ") : `Permission needed: ${artifact.action || "Protected action"}`}
            </span>
            <span className={`rounded-full border px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider ${isPcCmd ? "border-white/30 bg-white/10 text-zinc-200" : "border-sky-400/35 bg-sky-500/15 text-sky-200"}`}>{isPcCmd ? "HOST PC" : "DOCKER WORKSPACE"}</span>
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wider uppercase ${theme.badge}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${theme.dot}`} />
              {theme.label}
            </span>
          </div>

          <div className="mt-2 flex items-start gap-2 rounded-xl border border-white/10 bg-black/35 px-3 py-2 font-mono text-xs text-zinc-100">
            <Terminal className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-400" />
            <code className="break-all whitespace-pre-wrap">{artifact.commandOrPath}</code>
          </div>

          {status ? (
            <div className="mt-3 space-y-2">
              <p className="flex items-center gap-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200">
                {status === "Denied" ? <X className="h-3.5 w-3.5 text-rose-400" /> : <Check className="h-3.5 w-3.5 text-emerald-400" />}
                {status}
              </p>
              {result && (result.stdout || result.stderr || result.error) && (
                <pre className="max-h-48 overflow-auto rounded-xl border border-white/10 bg-black/45 p-2.5 font-mono text-[11px] leading-relaxed text-zinc-200 whitespace-pre-wrap">
                  {result.stdout || ""}{result.stderr ? `\n${result.stderr}` : ""}{!result.stdout && !result.stderr && result.error ? result.error : ""}
                </pre>
              )}
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                disabled={busy}
                onClick={() => respond("once")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${theme.allowBtn}`}
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                {isPcCmd ? "Allow & run" : "Allow once"}
              </button>
              {!isPcCmd && (
                <button
                  disabled={busy}
                  onClick={() => respond("session")}
                  className="rounded-lg border border-white/20 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/10 disabled:opacity-50"
                >
                  Allow for this session
                </button>
              )}
              <button
                disabled={busy}
                onClick={() => respond("deny")}
                className="rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-white/10 disabled:opacity-50"
              >
                Deny
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
