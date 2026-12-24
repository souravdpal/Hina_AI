import { NextResponse } from "next/server";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CFG_PATH = path.join(os.homedir(), ".hina_github.json");

type GithubCfg = {
  botName: string;
  username: string;
  email: string;
  coAuthor: string;
  token?: string;
};

function readCfg(): GithubCfg {
  try {
    return JSON.parse(fs.readFileSync(CFG_PATH, "utf-8"));
  } catch {
    return { botName: "Dione", username: "", email: "", coAuthor: "" };
  }
}

export async function GET() {
  const c = readCfg();
  return NextResponse.json({
    botName: c.botName || "Dione",
    username: c.username || "",
    email: c.email || "",
    coAuthor: c.coAuthor || "",
    hasToken: Boolean(c.token && c.token.trim().length > 8),
  });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Partial<GithubCfg>;
  const prev = readCfg();
  const next: GithubCfg = {
    botName: String(body.botName ?? prev.botName ?? "Dione").trim().slice(0, 60) || "Dione",
    username: String(body.username ?? prev.username ?? "").trim().slice(0, 60),
    email: String(body.email ?? prev.email ?? "").trim().slice(0, 120),
    coAuthor: String(body.coAuthor ?? prev.coAuthor ?? "").trim().slice(0, 160),
    token:
      typeof body.token === "string" && body.token.trim()
        ? body.token.trim()
        : prev.token || "",
  };
  fs.writeFileSync(CFG_PATH, JSON.stringify(next, null, 2), { mode: 0o600 });
  try { fs.chmodSync(CFG_PATH, 0o600); } catch {}
  return NextResponse.json({ ok: true, hasToken: Boolean(next.token) });
}
