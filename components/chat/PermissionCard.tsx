"use client";

import { useState } from "react";
import { Check, ShieldAlert, X } from "lucide-react";
import type { SkillGuiArtifact } from "@/interface";

export function PermissionCard({ artifact }: { artifact: SkillGuiArtifact }) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const respond = async (decision: "once" | "session" | "deny") => {
    if (!artifact.permissionId || busy || status) return;
    setBusy(true);
    try {
      const response = await fetch("/api/permissions/respond", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: artifact.permissionId, decision }) });
      const body = await response.json();
      setStatus(response.ok ? decision === "deny" ? "Denied" : decision === "once" ? "Allowed once" : "Allowed for this session" : body.error || "Approval expired");
    } catch { setStatus("Could not send the response"); }
    finally { setBusy(false); }
  };
  const riskClass = artifact.risk === "high" ? "text-rose-600 dark:text-rose-400" : artifact.risk === "medium" ? "text-amber-600 dark:text-amber-300" : "text-emerald-600 dark:text-emerald-400";
  return <section className="col-span-full rounded-xl border border-amber-300/70 bg-amber-50/60 p-4 dark:border-amber-400/20 dark:bg-amber-400/[0.05]">
    <div className="flex gap-3">
      <ShieldAlert className={`mt-0.5 h-4 w-4 shrink-0 ${riskClass}`} />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">Permission needed: {artifact.action || "Protected action"}</div>
        <p className="mt-1 break-all font-mono text-xs text-zinc-600 dark:text-zinc-300">{artifact.commandOrPath}</p>
        <p className={`mt-1 text-[11px] font-medium uppercase ${riskClass}`}>{artifact.risk ?? "medium"} risk</p>
        {status ? <p className="mt-3 flex items-center gap-1 text-xs text-zinc-600 dark:text-zinc-300">{status === "Denied" ? <X className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5 text-emerald-500" />}{status}</p> : <div className="mt-3 flex flex-wrap gap-2">
          <button disabled={busy} onClick={() => respond("once")} className="rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50 dark:bg-white dark:text-zinc-900">Allow once</button>
          <button disabled={busy} onClick={() => respond("session")} className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium disabled:opacity-50 dark:border-zinc-700">Allow for this session</button>
          <button disabled={busy} onClick={() => respond("deny")} className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-600 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-300">Deny</button>
        </div>}
      </div>
    </div>
  </section>;
}
