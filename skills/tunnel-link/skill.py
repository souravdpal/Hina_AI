"""Read the live Cloudflare tunnel state created by the local Hina runner."""

import os
import re
import time
from pathlib import Path


URL_PATTERN = re.compile(r"https://[A-Za-z0-9.-]+\.trycloudflare\.com\Z")


def get_tunnel_link() -> dict:
    """Return the current tunnel link only while its managed process is alive."""
    project_root = Path(__file__).resolve().parents[2]
    run_dir = project_root / ".hina-run"
    try:
        in_container = Path("/.dockerenv").exists()
        state_dir = run_dir / "tunnel-state"
        url = (state_dir / "tunnel.url").read_text(encoding="utf-8").strip()
        if not URL_PATTERN.fullmatch(url):
            raise ValueError("invalid tunnel state")
        if in_container:
            heartbeat = (state_dir / "heartbeat").stat()
            if time.time() - heartbeat.st_mtime > 15:
                raise ValueError("the tunnel heartbeat is stale")
        else:
            pid_text = (run_dir / "tunnel.pid").read_text(encoding="utf-8").strip()
            pid = int(pid_text)
            if pid <= 1:
                raise ValueError("invalid tunnel pid")
            os.kill(pid, 0)
            cmdline = Path(f"/proc/{pid}/cmdline").read_bytes().replace(b"\0", b" ").decode(errors="replace")
            expected = f"{project_root}/hina.sh __tunnel"
            if expected not in cmdline:
                raise ValueError("the tunnel process is no longer active")
    except (OSError, ValueError, UnicodeError):
        return {"running": False, "message": "No Hina Cloudflare tunnel is currently running."}

    return {"running": True, "url": url}
