"use client";
import { useEffect, useState } from "react";
import { ExternalLink, Lock, Save } from "lucide-react";
import { HinaLogo } from "../brand/HinaLogo";

export function GithubSettingsPanel() {
  const [coAuthor, setCoAuthor] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    fetch("/api/github/config")
      .then((r) => r.json())
      .then((d) => {
        if (typeof d.coAuthor === "string") setCoAuthor(d.coAuthor);
      })
      .catch(() => {});
  }, []);

  const save = async () => {
    setStatus("Saving...");
    const r = await fetch("/api/github/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ botName: "Dione", coAuthor: coAuthor.trim() }),
    });
    const d = await r.json().catch(() => ({}));
    setStatus(d.ok ? "Saved" : "Save failed");
    if (d.ok) setTimeout(() => setStatus(""), 2500);
  };

  const cls =
    "w-full rounded-xl border border-white/10 bg-[#0b0b12] px-3 py-2 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-violet-400/60";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <HinaLogo size={30} />
          <div>
            <h2 className="text-sm font-semibold text-white">GitHub App — DioneSystem</h2>
            <p className="text-[11px] text-zinc-400">Branches, commits & PRs powered by the official DioneSystem GitHub App.</p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-medium text-emerald-200">
          <Lock className="h-3 w-3" /> dionecore
        </span>
      </div>

      <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3.5 text-xs text-zinc-300 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong className="text-white">Step 1:</strong> Install DioneSystem on the repos you want her to access.
          </span>
          <a
            href="https://github.com/apps/dionesystem"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-violet-400/40 bg-violet-500/15 px-2.5 py-1 text-[11px] font-medium text-violet-200 transition hover:bg-violet-500/25"
          >
            Manage repos <ExternalLink className="h-3 w-3" />
          </a>
        </div>
        <p className="text-[11px] text-zinc-400">
          <strong className="text-zinc-200">Step 2:</strong> Add your Co-Author trailer below so every commit credits your GitHub profile (keeps your real email private).
        </p>
      </div>

      <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="space-y-3">
        <div>
          <label className="mb-1 block text-[11px] font-medium text-zinc-400">
            Co-Author trailer (optional)
          </label>
          <input
            className={cls}
            type="text"
            value={coAuthor}
            onChange={(e) => setCoAuthor(e.target.value)}
            placeholder="Your Name <12345678+username@users.noreply.github.com>"
          />
          <p className="mt-1.5 text-[10px] text-zinc-500">
            Find your noreply email at <span className="text-zinc-300">GitHub → Settings → Emails</span>.
          </p>
        </div>

        <div className="flex items-center justify-between pt-1">
          <span className="text-[11px] text-emerald-300">{status}</span>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-xl bg-violet-500/85 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-violet-500"
          >
            <Save className="h-3.5 w-3.5" /> Save
          </button>
        </div>
      </form>
    </div>
  );
}
