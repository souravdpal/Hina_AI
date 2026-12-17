import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { InputFileError, readUserInputFile, removeUserInputFile, saveUserInputFiles } from "@/lib/files/user-input";

export const maxDuration = 60;

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in to upload files." }, { status: 401 });
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > 160 * 1024 * 1024) {
    return NextResponse.json({ error: "The selected files exceed the 150 MB upload limit." }, { status: 413 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Choose files to upload." }, { status: 400 });
  }
  const files = form.getAll("files").filter((value): value is File => typeof value !== "string");
  try {
    const uploaded = await saveUserInputFiles(user.id, files);
    return NextResponse.json({ files: uploaded.map(({ storagePath: _path, ...file }) => file) }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof InputFileError
      ? error.message
      : error instanceof Error
        ? error.message
        : "The files could not be saved.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in to download files." }, { status: 401 });
  const id = new URL(request.url).searchParams.get("id") ?? "";
  const file = await readUserInputFile(user.id, id);
  if (!file) return NextResponse.json({ error: "File not found." }, { status: 404 });
  const asciiName = file.filename.replace(/[^\x20-\x7e]|[\\";]/g, "_");
  const dispositionName = encodeURIComponent(file.filename).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  return new Response(file.bytes, {
    headers: {
      "Content-Type": file.mimeType,
      "Content-Length": String(file.size),
      "Content-Disposition": `attachment; filename="${asciiName}"; filename*=UTF-8''${dispositionName}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}

export async function DELETE(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in to manage files." }, { status: 401 });
  const id = new URL(request.url).searchParams.get("id") ?? "";
  const removed = await removeUserInputFile(user.id, id);
  return removed ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "File not found." }, { status: 404 });
}
