import fs from "fs";
import path from "path";
import { Readable } from "stream";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getSettings } from "@/lib/setting/settings";
import { mimeOf, normalizeRoots, resolveSafePath } from "@/lib/pc-bridge";

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const s = await Promise.resolve(getSettings(user.id));
  const roots = s.ok ? normalizeRoots(s.hostReadonlyPaths, s.playerStoragePath) : [];
  const target = new URL(request.url).searchParams.get("path") || "";
  const safe = resolveSafePath(target, roots);
  if (!safe) return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });

  const stat = fs.statSync(safe);
  const size = stat.size;
  const contentType = mimeOf(safe);
  const range = request.headers.get("range");

  if (range) {
    const [startStr, endStr] = range.replace(/bytes=/, "").split("-");
    const start = Math.min(Number(startStr) || 0, size - 1);
    const end = endStr ? Math.min(Number(endStr), size - 1) : size - 1;
    const chunk = end - start + 1;
    const stream = fs.createReadStream(safe, { start, end });
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      status: 206,
      headers: {
        "Content-Range": `bytes ${start}-${end}/${size}`,
        "Accept-Ranges": "bytes",
        "Content-Length": String(chunk),
        "Content-Type": contentType,
      },
    });
  }

  const stream = fs.createReadStream(safe);
  return new Response(Readable.toWeb(stream) as ReadableStream, {
    status: 200,
    headers: {
      "Accept-Ranges": "bytes",
      "Content-Length": String(size),
      "Content-Type": contentType,
      "Content-Disposition": `inline; filename="${path.basename(safe).replace(/"/g, "")}"`,
    },
  });
}
