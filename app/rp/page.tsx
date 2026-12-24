"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, ImagePlus, Loader2, Plus, Save, Settings2, Sparkles, Trash2, X } from "lucide-react";

type Character = { id: string; name: string; tagline: string; persona: string; imageUrl: string; createdAt: string; updatedAt: string };
type RpSettings = { rpApiKey: string; rpCompletionUrl: string; rpModel: string };
const emptyCharacter = { name: "", tagline: "", persona: "", imageUrl: "" };
const defaults: RpSettings = { rpApiKey: "", rpCompletionUrl: "https://api.openai.com/v1/chat/completions", rpModel: "gpt-4o-mini" };

export default function RpPage() {
  const router = useRouter();
  const [characters, setCharacters] = useState<Character[]>([]);
  const [draft, setDraft] = useState(emptyCharacter);
  const [editingId, setEditingId] = useState("");
  const [settings, setSettings] = useState<RpSettings>(defaults);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showCreator, setShowCreator] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const [characterResponse, settingsResponse] = await Promise.all([fetch("/api/rp/characters", { cache: "no-store" }), fetch("/api/rp/settings", { cache: "no-store" })]);
        if (characterResponse.status === 401 || settingsResponse.status === 401) { router.replace("/login"); return; }
        const characterData = await characterResponse.json();
        const settingsData = await settingsResponse.json();
        if (!characterResponse.ok) throw new Error(characterData.error || "Characters could not be loaded.");
        if (!settingsResponse.ok) throw new Error(settingsData.error || "RP settings could not be loaded.");
        if (!active) return;
        setCharacters(characterData.characters ?? []);
        setSettings({ ...defaults, ...settingsData.settings });
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "RP data could not be loaded.");
      } finally { if (active) setLoading(false); }
    }
    void load();
    return () => { active = false; };
  }, [router]);

  const saveCharacter = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/rp/characters", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...draft, ...(editingId ? { id: editingId } : {}) }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Character could not be saved.");
      setCharacters((items) => [data.character, ...items.filter((item) => item.id !== data.character.id)]);
      setShowCreator(false); setEditingId(""); setDraft(emptyCharacter); setMessage("Character saved.");
    } catch (e) { setError(e instanceof Error ? e.message : "Character could not be saved."); }
    finally { setSaving(false); }
  };

  const saveRpSettings = async (event: React.FormEvent) => {
    event.preventDefault(); setSaving(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/rp/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "RP settings could not be saved.");
      setSettings({ ...defaults, ...data.settings }); setMessage("RP settings saved."); setShowSettings(false);
    } catch (e) { setError(e instanceof Error ? e.message : "RP settings could not be saved."); }
    finally { setSaving(false); }
  };

  const editCharacter = (character: Character) => {
    setEditingId(character.id); setDraft({ name: character.name, tagline: character.tagline, persona: character.persona, imageUrl: character.imageUrl }); setShowCreator(true); setShowSettings(false);
  };

  const deleteCharacter = async (character: Character) => {
    if (!window.confirm(`Delete ${character.name}? Existing chats will remain in your history.`)) return;
    const response = await fetch(`/api/rp/characters?id=${encodeURIComponent(character.id)}`, { method: "DELETE" });
    if (response.ok) setCharacters((items) => items.filter((item) => item.id !== character.id));
    else setError("Character could not be deleted.");
  };

  const startRp = (character: Character) => { router.push(`/?rpCharacter=${encodeURIComponent(character.id)}`); };

  return <main className="min-h-dvh bg-[#0b0b10] text-zinc-100">
    <div className="mx-auto max-w-6xl px-5 py-7 sm:px-8">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-6">
        <div className="flex items-center gap-3">
          <Link href="/" aria-label="Back to chat" className="rounded-xl border border-white/10 p-2.5 text-zinc-300 hover:bg-white/5"><ArrowLeft className="h-4 w-4" /></Link>
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-fuchsia-500 to-rose-500"><Sparkles className="h-5 w-5" /></div>
          <div><p className="text-xs font-medium uppercase tracking-[.2em] text-fuchsia-300">Dione roleplay</p><h1 className="text-xl font-semibold">Your characters</h1></div>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => { setShowSettings(true); setShowCreator(false); setError(""); }} className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-3.5 py-2.5 text-sm text-zinc-200 hover:bg-white/5"><Settings2 className="h-4 w-4" /> RP settings</button>
          <button type="button" onClick={() => { setEditingId(""); setDraft(emptyCharacter); setShowCreator(true); setShowSettings(false); setError(""); }} className="inline-flex items-center gap-2 rounded-xl bg-fuchsia-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-fuchsia-400"><Plus className="h-4 w-4" /> Create character</button>
        </div>
      </header>

      <section className="py-8">
        <div className="mb-6 max-w-2xl"><h2 className="text-2xl font-semibold tracking-tight">Choose who you’ll meet</h2><p className="mt-2 text-sm leading-6 text-zinc-400">Build characters with their own look, voice, and story. Each new RP chat keeps its character and story history together.</p></div>
        {error && <div role="alert" className="mb-5 rounded-xl border border-rose-400/30 bg-rose-400/10 px-4 py-3 text-sm text-rose-200">{error}</div>}
        {message && <div role="status" className="mb-5 rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-200">{message}</div>}
        {loading ? <div className="flex items-center gap-2 py-16 text-sm text-zinc-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading characters…</div> : characters.length ? <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {characters.map((character) => <article key={character.id} className="group overflow-hidden rounded-2xl border border-white/10 bg-[#14141b] shadow-[0_10px_35px_rgba(0,0,0,.2)]">
            <div className="relative aspect-[4/3] overflow-hidden bg-gradient-to-br from-fuchsia-950 via-zinc-900 to-rose-950">
              {character.imageUrl ? <>
                <div aria-hidden="true" className="absolute inset-0 scale-110 bg-cover bg-center opacity-40 blur-2xl" style={{ backgroundImage: `url("${character.imageUrl.replaceAll('"', '%22')}")` }} />
                <div aria-hidden="true" className="absolute inset-0 bg-center bg-no-repeat" style={{ backgroundImage: `url("${character.imageUrl.replaceAll('"', '%22')}")`, backgroundSize: "contain" }} />
              </> : <div className="flex h-full items-center justify-center"><ImagePlus className="h-10 w-10 text-white/25" /></div>}
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent p-4 pt-12"><h3 className="text-xl font-semibold text-white">{character.name}</h3>{character.tagline && <p className="mt-1 line-clamp-2 text-sm text-zinc-200">{character.tagline}</p>}</div>
              <div className="absolute right-3 top-3 flex gap-1.5 opacity-100 transition sm:opacity-0 sm:group-hover:opacity-100"><button type="button" onClick={() => editCharacter(character)} className="rounded-lg bg-black/55 px-3 py-1.5 text-xs text-white backdrop-blur">Edit</button><button type="button" aria-label={`Delete ${character.name}`} onClick={() => void deleteCharacter(character)} className="rounded-lg bg-black/55 p-2 text-white backdrop-blur"><Trash2 className="h-3.5 w-3.5" /></button></div>
            </div>
            <div className="p-4"><p className="line-clamp-3 min-h-[3.75rem] text-sm leading-5 text-zinc-400">{character.persona}</p><button type="button" onClick={() => startRp(character)} className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-zinc-200"><Sparkles className="h-4 w-4" /> Start roleplay</button></div>
          </article>)}
        </div> : <div className="rounded-2xl border border-dashed border-white/15 bg-white/[.02] px-6 py-14 text-center"><div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-fuchsia-400/10 text-fuchsia-300"><Sparkles className="h-5 w-5" /></div><h3 className="mt-4 text-lg font-semibold">Your first character starts here</h3><p className="mx-auto mt-2 max-w-md text-sm text-zinc-400">Give them a name, a picture, and enough personality and background to make the story feel like theirs.</p><button type="button" onClick={() => setShowCreator(true)} className="mt-5 rounded-xl bg-fuchsia-500 px-4 py-2.5 text-sm font-semibold hover:bg-fuchsia-400">Create a character</button></div>}
      </section>
    </div>

    {(showCreator || showSettings) && <div role="dialog" aria-modal="true" className="fixed inset-0 z-40 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-5" onMouseDown={(e) => { if (e.target === e.currentTarget) { setShowCreator(false); setShowSettings(false); } }}>
      <div className="max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-t-2xl border border-white/10 bg-[#14141b] p-5 shadow-2xl sm:rounded-2xl sm:p-6">
        <div className="mb-5 flex items-start justify-between"><div><h2 className="text-lg font-semibold">{showSettings ? "RP model settings" : editingId ? "Edit character" : "Create a character"}</h2><p className="mt-1 text-sm text-zinc-400">{showSettings ? "Roleplay uses this endpoint and API key." : "Character notes stay private to the RP system prompt."}</p></div><button type="button" onClick={() => { setShowCreator(false); setShowSettings(false); }} aria-label="Close" className="rounded-lg p-2 text-zinc-400 hover:bg-white/5"><X className="h-4 w-4" /></button></div>
        {showCreator ? <form onSubmit={saveCharacter} className="space-y-4">
          <label className="block text-sm">Character name<input required maxLength={80} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Eliane" className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/20 px-3.5 py-3 text-sm outline-none focus:border-fuchsia-400/60" /></label>
          <label className="block text-sm">Short description<input maxLength={180} value={draft.tagline} onChange={(e) => setDraft({ ...draft, tagline: e.target.value })} placeholder="A guarded detective with a soft spot for old jazz" className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/20 px-3.5 py-3 text-sm outline-none focus:border-fuchsia-400/60" /></label>
          <label className="block text-sm">Character picture URL<input type="url" value={draft.imageUrl} onChange={(e) => setDraft({ ...draft, imageUrl: e.target.value })} placeholder="https://…" className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/20 px-3.5 py-3 text-sm outline-none focus:border-fuchsia-400/60" /></label>
          {draft.imageUrl && <div className="h-40 rounded-xl bg-gradient-to-br from-fuchsia-950 via-zinc-900 to-rose-950 bg-center bg-no-repeat" style={{ backgroundImage: `url("${draft.imageUrl.replaceAll('"', '%22')}")`, backgroundSize: "contain" }} />}
          <label className="block text-sm">Persona and background<textarea required rows={9} maxLength={20000} value={draft.persona} onChange={(e) => setDraft({ ...draft, persona: e.target.value })} placeholder={"Who they are, how they speak, what they want, their history, boundaries, and the setting…"} className="mt-1.5 w-full resize-y rounded-xl border border-white/10 bg-black/20 px-3.5 py-3 text-sm leading-6 outline-none focus:border-fuchsia-400/60" /><span className="mt-1 block text-right text-xs text-zinc-500">{draft.persona.length}/20,000</span></label>
          {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
          <div className="flex justify-end gap-2 border-t border-white/10 pt-4"><button type="button" onClick={() => setShowCreator(false)} className="rounded-xl px-4 py-2.5 text-sm text-zinc-300 hover:bg-white/5">Cancel</button><button disabled={saving} className="inline-flex items-center gap-2 rounded-xl bg-fuchsia-500 px-4 py-2.5 text-sm font-semibold disabled:opacity-50"><Save className="h-4 w-4" />{saving ? "Saving…" : "Save character"}</button></div>
        </form> : <form onSubmit={saveRpSettings} className="space-y-4">
          <label className="block text-sm">RP API base URL<input required type="url" value={settings.rpCompletionUrl} onChange={(e) => setSettings({ ...settings, rpCompletionUrl: e.target.value })} placeholder="https://api.openai.com/v1/chat/completions" className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/20 px-3.5 py-3 text-sm outline-none focus:border-fuchsia-400/60" /></label>
          <label className="block text-sm">RP API key<input type="password" autoComplete="new-password" value={settings.rpApiKey} onChange={(e) => setSettings({ ...settings, rpApiKey: e.target.value })} placeholder="Enter key for RP provider" className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/20 px-3.5 py-3 text-sm outline-none focus:border-fuchsia-400/60" /></label>
          <label className="block text-sm">Model<input required value={settings.rpModel} onChange={(e) => setSettings({ ...settings, rpModel: e.target.value })} placeholder="gpt-4o-mini" className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/20 px-3.5 py-3 text-sm outline-none focus:border-fuchsia-400/60" /></label>
          <p className="text-xs leading-5 text-zinc-500">RP has its own provider credentials. Other Dione chats keep using the main Settings connection.</p>
          {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
          <div className="flex justify-end gap-2 border-t border-white/10 pt-4"><button type="button" onClick={() => setShowSettings(false)} className="rounded-xl px-4 py-2.5 text-sm text-zinc-300 hover:bg-white/5">Cancel</button><button disabled={saving} className="inline-flex items-center gap-2 rounded-xl bg-fuchsia-500 px-4 py-2.5 text-sm font-semibold disabled:opacity-50">{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}{saving ? "Saving…" : "Save RP settings"}</button></div>
        </form>}
      </div>
    </div>}
  </main>;
}
