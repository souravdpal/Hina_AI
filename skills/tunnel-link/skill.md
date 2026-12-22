---
name: Hina Tunnel Link
description: Read the current public Cloudflare Quick Tunnel link managed by hina.sh.
mode: all
functions:
  - get_tunnel_link
---

Use this skill when the user asks for the current Hina tunnel link or whether a tunnel is running. Read the current local tunnel state; never guess or reuse a previous link. If no managed tunnel is running, tell the user to start Hina with `./hina.sh dev` (or `./hina.sh prod` after building) on the Hina host. The script starts the Cloudflare Quick Tunnel together with the app.

## Function: get_tunnel_link
Return the currently running Cloudflare Quick Tunnel URL managed by `hina.sh`, or a clear stopped result.

Arguments: none.

Returns: an object with `running`, and the current `url` when available.
