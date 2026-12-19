import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { deleteRpCharacter, listRpCharacters, saveRpCharacter } from "@/lib/ai/memory";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in to manage RP characters." }, { status: 401 });
  return NextResponse.json({ characters: listRpCharacters(user.id) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in to manage RP characters." }, { status: 401 });
  try {
    const body = await request.json() as Record<string, unknown>;
    const id = typeof body.id === "string" && /^[\w-]{1,100}$/.test(body.id) ? body.id : `character-${crypto.randomUUID()}`;
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
    const tagline = typeof body.tagline === "string" ? body.tagline.trim().slice(0, 180) : "";
    const persona = typeof body.persona === "string" ? body.persona.trim().slice(0, 20_000) : "";
    const imageUrl = typeof body.imageUrl === "string" ? body.imageUrl.trim().slice(0, 2000) : "";
    if (!name || !persona) return NextResponse.json({ error: "Add a character name and persona." }, { status: 400 });
    if (imageUrl && !imageUrl.startsWith("/") && !/^https?:\/\//i.test(imageUrl)) return NextResponse.json({ error: "Use an http(s) image URL or a local app path." }, { status: 400 });
    const character = saveRpCharacter(user.id, { id, name, tagline, persona, imageUrl });
    return NextResponse.json({ ok: true, character });
  } catch {
    return NextResponse.json({ error: "Character could not be saved." }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in to manage RP characters." }, { status: 401 });
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^[\w-]{1,100}$/.test(id)) return NextResponse.json({ error: "Choose a valid character." }, { status: 400 });
  deleteRpCharacter(user.id, id);
  return NextResponse.json({ ok: true });
}
