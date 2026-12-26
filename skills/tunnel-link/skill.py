"""Read the live Cloudflare tunnel state created by the local Dione runner."""

import os
import re
from pathlib import Path


URL_PATTERN = re.compile(r"https://[A-Za-z0-9.-]+\.trycloudflare\.com\Z")


def get_tunnel_link() -> dict:
    """Return the current tunnel link only while its managed process is alive."""
    project_root = Path(__file__).resolve().parents[2]
    run_dir = project_root / ".dione-run"
    try:
        url = (run_dir / "tunnel.url").read_text(encoding="utf-8").strip()
        if not URL_PATTERN.fullmatch(url):
            raise ValueError("invalid tunnel state")
        pid_text = (run_dir / "tunnel.pid").read_text(encoding="utf-8").strip()
        pid = int(pid_text)
        if pid <= 1:
            raise ValueError("invalid tunnel pid")
        os.kill(pid, 0)
        cmdline = Path(f"/proc/{pid}/cmdline").read_bytes().replace(b"\0", b" ").decode(errors="replace")
        if "cloudflared tunnel --url" not in cmdline:
            raise ValueError("the tunnel process is no longer active")
    except (OSError, ValueError, UnicodeError):
        return {"running": False, "message": "No Dione Cloudflare tunnel is currently running."}

    return {"running": True, "url": url}
