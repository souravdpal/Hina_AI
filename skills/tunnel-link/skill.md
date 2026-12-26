---
name: Dione Tunnel Link
description: Read the current public Cloudflare Quick Tunnel link managed by Dione.sh.
mode: all
functions:
  - get_tunnel_link
---

Use this skill when the user asks for the current Dione tunnel link or whether a tunnel is running. Read the current local tunnel state; never guess or reuse a previous link. Tunneling is optional. If no managed tunnel is running, tell the user to start Dione with `./Dione.sh dev --tunnel` or `./Dione.sh prod --tunnel` on the Dione host.

## Function: get_tunnel_link
Return the currently running Cloudflare Quick Tunnel URL managed by `Dione.sh`, or a clear stopped result.

Arguments: none.

Returns: an object with `running`, and the current `url` when available.
