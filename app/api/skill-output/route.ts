import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { findUserOutputFile } from "@/lib/files/user-output";

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in to download this file." }, { status: 401 });

  const query = new URL(request.url).searchParams;
  const skillId = query.get("skill_id") ?? "";
  const relativePath = query.get("path") ?? "";
  const file = await findUserOutputFile(user.id, skillId, relativePath);
  if (!file) return NextResponse.json({ error: "The output file could not be found." }, { status: 404 });

  const asciiName = file.filename.replace(/[^\x20-\x7e]|[\\";]/g, "_");
  const encodedName = encodeURIComponent(file.filename).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  const stream = Readable.toWeb(createReadStream(file.path)) as ReadableStream<Uint8Array>;
  return new Response(stream, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(file.size),
      "Content-Disposition": `attachment; filename="${asciiName}"; filename*=UTF-8''${encodedName}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
