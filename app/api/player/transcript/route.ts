import { NextResponse } from "next/server";
import { spawn } from "node:child_process";
import path from "node:path";

function isSafeYouTubeUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    const h = u.hostname.toLowerCase();
    return (
      h === "youtube.com" ||
      h === "www.youtube.com" ||
      h === "m.youtube.com" ||
      h === "youtu.be" ||
      h === "music.youtube.com"
    );
  } catch {
    return false;
  }
}

const PY_SCRIPT = `
import json, sys, urllib.request, yt_dlp

url = sys.argv[1]
req_lang = (sys.argv[2] if len(sys.argv) > 2 else "auto").strip().lower()

opts = {
    "quiet": True,
    "no_warnings": True,
    "no_color": True,
    "skip_download": True,
    "writesubtitles": True,
    "writeautomaticsub": True,
}

with yt_dlp.YoutubeDL(opts) as ydl:
    info = ydl.extract_info(url, download=False)

manual = info.get("subtitles") or {}
auto = info.get("automatic_captions") or {}

# Build clean list of available languages
priority = ["en", "en-IN", "en-US", "en-GB", "hi", "hi-orig"]
all_langs = []
for code in priority + sorted(set(list(manual.keys()) + list(auto.keys()))):
    if (code in manual or code in auto) and code not in all_langs and not code.endswith("-orig"):
        all_langs.append(code)
all_langs = all_langs[:12]

def pick_track(lang_pref):
    candidates = [lang_pref] if lang_pref and lang_pref != "auto" else []
    candidates += priority + all_langs
    for is_auto, source in ((False, manual), (True, auto)):
        for code in candidates:
            tracks = source.get(code)
            if not tracks:
                continue
            for fmt in ("json3", "srv1", "vtt"):
                for t in tracks:
                    if t.get("ext") == fmt and t.get("url"):
                        return code, is_auto, fmt, t["url"]
    return None, False, None, None

lang, is_auto, fmt, sub_url = pick_track(req_lang)
if not sub_url:
    print(json.dumps({"ok": True, "lang": "", "isAuto": False, "availableLangs": all_langs, "segments": []}))
    sys.exit(0)

req = urllib.request.Request(sub_url, headers={"User-Agent": "Mozilla/5.0"})
with urllib.request.urlopen(req, timeout=15) as resp:
    raw = resp.read().decode("utf-8", errors="ignore")

segments = []
if fmt == "json3":
    data = json.loads(raw)
    for ev in data.get("events", []):
        segs = ev.get("segs")
        if not segs:
            continue
        txt = "".join(s.get("utf8", "") for s in segs).replace("\\n", " ").strip()
        if not txt:
            continue
        start = float(ev.get("tStartMs", 0)) / 1000.0
        dur = float(ev.get("dDurationMs", 2500)) / 1000.0
        if segments and abs(segments[-1]["start"] - start) < 0.05 and txt == segments[-1]["text"]:
            continue
        segments.append({"start": round(start, 2), "end": round(start + dur, 2), "text": txt})
else:
    # Simple fallback parser for VTT
    import re
    blocks = re.split(r"\\n\\s*\\n", raw)
    ts_re = re.compile(r"(\\d{2}:)?(\\d{2}):(\\d{2})\\.(\\d{3})\\s*-->\\s*(\\d{2}:)?(\\d{2}):(\\d{2})\\.(\\d{3})")
    for b in blocks:
        m = ts_re.search(b)
        if not m:
            continue
        lines = [ln.strip() for ln in b.splitlines() if ln.strip() and "-->" not in ln and not ln.startswith("WEBVTT")]
        txt = re.sub(r"<[^>]+>", "", " ".join(lines)).strip()
        if not txt:
            continue
        sh = int((m.group(1) or "0:").rstrip(":"))
        sm, ss, sms = int(m.group(2)), int(m.group(3)), int(m.group(4))
        eh = int((m.group(5) or "0:").rstrip(":"))
        em, es, ems = int(m.group(6)), int(m.group(7)), int(m.group(8))
        start = sh * 3600 + sm * 60 + ss + sms / 1000.0
        end = eh * 3600 + em * 60 + es + ems / 1000.0
        segments.append({"start": round(start, 2), "end": round(end, 2), "text": txt})

print(json.dumps({
    "ok": True,
    "lang": lang,
    "isAuto": is_auto,
    "availableLangs": all_langs,
    "segments": segments[:1500],
}))
`;

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const url = typeof body?.url === "string" ? body.url.trim() : "";
    const lang = typeof body?.lang === "string" ? body.lang.trim() : "auto";

    if (!isSafeYouTubeUrl(url)) {
      return NextResponse.json({ ok: false, error: "Valid YouTube URL required." }, { status: 400 });
    }

    const pythonBin = path.join(process.cwd(), ".venv", "bin", "python");
    const result = await new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
      const proc = spawn(pythonBin, ["-c", PY_SCRIPT, url, lang], { shell: false });
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => proc.kill("SIGTERM"), 25000);
      proc.stdout.on("data", (d) => (stdout += d.toString()));
      proc.stderr.on("data", (d) => (stderr += d.toString()));
      proc.on("close", (code) => {
        clearTimeout(timer);
        resolve({ code: code ?? 1, stdout, stderr });
      });
    });

    if (result.code !== 0 || !result.stdout.trim()) {
      return NextResponse.json(
        { ok: false, error: result.stderr.trim().slice(0, 300) || "Failed to load transcript." },
        { status: 500 }
      );
    }

    const lastLine = result.stdout.trim().split("\n").pop() || "{}";
    return NextResponse.json(JSON.parse(lastLine));
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Unknown error" },
      { status: 500 }
    );
  }
}
