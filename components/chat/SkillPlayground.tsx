"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, Code2, ImagePlus, Loader2, Play, RotateCcw, Sparkles } from "lucide-react";
import type { ChatStreamEvent, SkillGuiArtifact } from "@/interface/chat";
import type { SkillSummary } from "@/lib/ai/skills";
import { SkillArtifacts } from "./SkillArtifacts";

type RegistryResponse = { skills?: SkillSummary[]; error?: string };
type FormSchema = Record<string, unknown>;

function propertiesOf(schema: FormSchema) {
  return schema.properties && typeof schema.properties === "object" ? schema.properties as Record<string, FormSchema> : {};
}

function initialValue(schema: FormSchema): unknown {
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];
  if (schema.default !== undefined) return schema.default;
  if (schema.type === "object") return initialArguments(schema);
  if (schema.type === "array") return "";
  if (schema.type === "boolean") return false;
  if (schema.type === "number" || schema.type === "integer") return typeof schema.minimum === "number" ? schema.minimum : "";
  return "";
}

function initialArguments(schema?: FormSchema): Record<string, unknown> {
  if (!schema) return {};
  return Object.fromEntries(Object.entries(propertiesOf(schema)).map(([name, property]) => [name, initialValue(property)]));
}

function setNestedValue(source: Record<string, unknown>, path: string[], value: unknown): Record<string, unknown> {
  const [key, ...rest] = path;
  if (!key) return source;
  return { ...source, [key]: rest.length ? setNestedValue((source[key] && typeof source[key] === "object" ? source[key] : {}) as Record<string, unknown>, rest, value) : value };
}

function labelFor(name: string) {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").replace(/^./, (letter) => letter.toUpperCase());
}

function collectArguments(schema: FormSchema, values: Record<string, unknown>, prefix = "") {
  const output: Record<string, unknown> = {};
  const required = Array.isArray(schema.required) ? schema.required.filter((item): item is string => typeof item === "string") : [];
  for (const [name, property] of Object.entries(propertiesOf(schema))) {
    const value = values[name];
    const fieldName = prefix ? `${prefix} · ${labelFor(name)}` : labelFor(name);
    if (value === undefined || value === "") {
      if (required.includes(name)) throw new Error(`${fieldName} is required.`);
      continue;
    }
    if (property.type === "object") {
      const nested = collectArguments(property, value as Record<string, unknown>, fieldName);
      if (Object.keys(nested).length) output[name] = nested;
    } else if (property.type === "array") {
      const items = Array.isArray(value) ? value : String(value).split(/[\n,]/);
      const parsedItems = items.map((item) => typeof item === "string" ? item.trim() : item).filter((item) => item !== "");
      output[name] = property.items && typeof property.items === "object" && (property.items as FormSchema).type === "number"
        ? parsedItems.map(Number).filter(Number.isFinite)
        : property.items && typeof property.items === "object" && (property.items as FormSchema).type === "integer"
          ? parsedItems.map(Number).filter(Number.isFinite).map(Math.round)
          : parsedItems;
    } else if (property.type === "number" || property.type === "integer") {
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) throw new Error(`${fieldName} must be a number.`);
      output[name] = property.type === "integer" ? Math.round(numeric) : numeric;
    } else {
      output[name] = value;
    }
  }
  return output;
}

export function SkillPlayground() {
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [skillId, setSkillId] = useState("");
  const [functionName, setFunctionName] = useState("");
  const [argumentValues, setArgumentValues] = useState<Record<string, unknown>>({});
  const [imagePrompt, setImagePrompt] = useState("");
  const [imageSize, setImageSize] = useState("1024x1024");
  const [artifacts, setArtifacts] = useState<SkillGuiArtifact[]>([]);
  const [progress, setProgress] = useState<string[]>([]);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/skills/preview", { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json() as RegistryResponse;
        if (!response.ok) throw new Error(data.error || "Could not load skill functions.");
        if (!active) return;
        const available = data.skills ?? [];
        setSkills(available);
        const firstSkill = available[0];
        if (firstSkill) {
          setSkillId(firstSkill.id);
          const firstFunction = firstSkill.functions[0];
          setFunctionName(firstFunction?.name ?? "");
          setArgumentValues(initialArguments(firstFunction?.parameters));
        }
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load skill functions.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const selectedSkill = skills.find((skill) => skill.id === skillId);
  const selectedFunction = selectedSkill?.functions.find((fn) => fn.name === functionName);
  const functionChoices = selectedSkill?.functions ?? [];

  const renderFields = (schema: FormSchema, values: Record<string, unknown>, path: string[] = []): ReactNode => {
    const required = Array.isArray(schema.required) ? schema.required.filter((item): item is string => typeof item === "string") : [];
    return Object.entries(propertiesOf(schema)).map(([name, property]) => {
      const fieldPath = [...path, name];
      const fieldValue = values[name];
      const label = labelFor(name);
      const commonClass = "w-full rounded-lg border border-zinc-200 bg-white px-3 py-2.5 text-sm text-zinc-900 outline-none focus:border-violet-400 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100";
      const update = (value: unknown) => setArgumentValues((current) => setNestedValue(current, fieldPath, value));
      const description = typeof property.description === "string" ? property.description : "";
      if (property.type === "object") return <fieldset key={fieldPath.join(".")} className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-700"><legend className="px-1 text-xs font-semibold text-zinc-700 dark:text-zinc-200">{label}{required.includes(name) ? " *" : ""}</legend>{description && <p className="mb-2 text-xs text-zinc-500">{description}</p>}<div className="space-y-3">{renderFields(property, (fieldValue && typeof fieldValue === "object" ? fieldValue : {}) as Record<string, unknown>, fieldPath)}</div></fieldset>;
      const enumValues = Array.isArray(property.enum) ? property.enum : null;
      let input: ReactNode;
      if (enumValues) input = <select value={String(fieldValue ?? "")} onChange={(event) => update(event.target.value)} className={commonClass}>{enumValues.map((option) => <option key={String(option)} value={String(option)}>{String(option)}</option>)}</select>;
      else if (property.type === "boolean") input = <input type="checkbox" checked={fieldValue === true} onChange={(event) => update(event.target.checked)} className="h-4 w-4 accent-violet-600" />;
      else if (property.type === "number" || property.type === "integer") input = <input type="number" value={typeof fieldValue === "number" ? fieldValue : ""} min={typeof property.minimum === "number" ? property.minimum : undefined} max={typeof property.maximum === "number" ? property.maximum : undefined} step={property.type === "integer" ? 1 : typeof property.multipleOf === "number" ? property.multipleOf : "any"} onChange={(event) => update(event.target.value)} className={commonClass} />;
      else if (property.type === "array") input = <textarea value={Array.isArray(fieldValue) ? fieldValue.join("\n") : String(fieldValue ?? "")} onChange={(event) => update(event.target.value)} rows={3} placeholder="One item per line" className={`${commonClass} resize-y`} />;
      else if (property.type === "string" && (property.multiline === true || (typeof property.maxLength === "number" && property.maxLength > 200) || /prompt|description|text|content|query/i.test(name))) input = <textarea value={String(fieldValue ?? "")} onChange={(event) => update(event.target.value)} rows={3} maxLength={typeof property.maxLength === "number" ? property.maxLength : undefined} className={`${commonClass} resize-y`} />;
      else input = <input type="text" value={String(fieldValue ?? "")} onChange={(event) => update(event.target.value)} maxLength={typeof property.maxLength === "number" ? property.maxLength : undefined} className={commonClass} />;
      return <label key={fieldPath.join(".")} className="block space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300"><span>{label}{required.includes(name) ? " *" : ""}</span>{input}{description && <span className="block font-normal leading-4 text-zinc-500 dark:text-zinc-400">{description}</span>}</label>;
    });
  };

  const runFunction = async () => {
    let argumentsObject: Record<string, unknown>;
    try {
      argumentsObject = selectedFunction ? collectArguments(selectedFunction.parameters, argumentValues) : {};
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Check the required fields."); return; }

    setRunning(true);
    setArtifacts([]);
    setProgress([]);
    setResult("");
    setError("");
    try {
      const response = await fetch("/api/skills/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skillId, functionName, arguments: argumentsObject }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(payload.error || `Skill request failed (${response.status}).`);
      }
      if (!response.body) throw new Error("The skill did not return a result stream.");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let streamError = "";
      const consume = (block: string) => {
        const line = block.split(/\r?\n/).find((entry) => entry.startsWith("data:"));
        if (!line) return;
        try {
          const event = JSON.parse(line.slice(5).trim()) as ChatStreamEvent;
          if (event.type === "skill_artifact") setArtifacts((current) => [...current, event.artifact]);
          else if (event.type === "assistant_progress" || event.type === "status") setProgress((current) => [...current, event.message]);
          else if (event.type === "done") setResult(event.response);
          else if (event.type === "error") streamError = event.error;
        } catch {
          // Ignore malformed frames and keep reading the skill's event stream.
        }
      };
      while (true) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop() ?? "";
        blocks.forEach(consume);
        if (done) break;
      }
      if (buffer.trim()) consume(buffer);
      if (streamError) throw new Error(streamError);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The skill could not complete.");
    } finally {
      setRunning(false);
    }
  };

  const createImage = async () => {
    if (imagePrompt.trim().length < 3) { setError("Describe the image you want to create."); return; }
    setRunning(true); setArtifacts([]); setProgress(["Creating your image…"]); setResult(""); setError("");
    try {
      const response = await fetch("/api/skills/image-create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: imagePrompt.trim(), size: imageSize }),
      });
      const payload = await response.json() as { error?: string; artifact?: SkillGuiArtifact };
      if (!response.ok || !payload.artifact) throw new Error(payload.error || `Image request failed (${response.status}).`);
      setArtifacts([payload.artifact]);
      setProgress(["Image created."]);
      setResult("Generated image is ready.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Image generation failed."); }
    finally { setRunning(false); }
  };

  const resetOutput = () => {
    setArtifacts([]);
    setProgress([]);
    setResult("");
    setError("");
  };

  return (
    <main className="min-h-dvh bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <header className="sticky top-0 z-20 border-b border-zinc-200/80 bg-white/90 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/90">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link href="/" className="inline-flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"><ArrowLeft className="h-4 w-4" />Back to chat</Link>
          <span className="flex items-center gap-2 text-sm font-semibold"><Code2 className="h-4 w-4 text-violet-500" />Skill Lab</span>
        </div>
      </header>

      <div className="mx-auto grid max-w-6xl gap-5 px-4 py-6 sm:px-6 lg:grid-cols-[minmax(280px,360px)_minmax(0,1fr)]">
        <section className="h-fit rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70">
          <div className="mb-4">
            <h1 className="text-lg font-semibold">Skills and image creation</h1>
            <p className="mt-1 text-xs leading-5 text-zinc-500 dark:text-zinc-400">Run a skill directly or create an image with your configured image provider.</p>
          </div>
          <div className="mb-5 space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/60 p-3.5 dark:border-indigo-500/20 dark:bg-indigo-500/5">
            <div className="flex items-center gap-2 text-sm font-semibold"><ImagePlus className="h-4 w-4 text-indigo-500" />Create an image</div>
            <label className="block space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Describe the image<textarea value={imagePrompt} onChange={(event) => setImagePrompt(event.target.value)} rows={4} maxLength={4000} placeholder="A tiny glass greenhouse on a rainy rooftop at night, cinematic lighting…" className="w-full resize-y rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm leading-5 outline-none focus:border-indigo-400 dark:border-zinc-700 dark:bg-zinc-950" /></label>
            <label className="block space-y-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">Image shape<select value={imageSize} onChange={(event) => setImageSize(event.target.value)} className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"><option value="1024x1024">Square</option><option value="1536x1024">Landscape</option><option value="1024x1536">Portrait</option></select></label>
            <button type="button" onClick={() => void createImage()} disabled={running || imagePrompt.trim().length < 3} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:cursor-wait disabled:opacity-50">{running && progress[0]?.includes("Creating") ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}{running && progress[0]?.includes("Creating") ? "Creating…" : "Create image"}</button>
          </div>
          {loading ? <div className="flex items-center gap-2 py-8 text-sm text-zinc-500"><Loader2 className="h-4 w-4 animate-spin" />Loading skills…</div> : error && !skills.length ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">{error}</p> : !skills.length ? <p className="rounded-xl bg-zinc-50 p-3 text-sm text-zinc-500 dark:bg-zinc-800">No executable, documented skill functions found. Add a valid skill folder, `skill.py`, and `## Function:` entry to its `skill.md`.</p> : <>
            <label className="mb-3 block space-y-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300">Skill
              <select value={skillId} onChange={(event) => { const next = skills.find((skill) => skill.id === event.target.value); const nextFunction = next?.functions[0]; setSkillId(event.target.value); setFunctionName(nextFunction?.name ?? ""); setArgumentValues(initialArguments(nextFunction?.parameters)); resetOutput(); }} className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100">
                {skills.map((skill) => <option key={skill.id} value={skill.id}>{skill.name} · {skill.id}</option>)}
              </select>
            </label>
            <label className="mb-3 block space-y-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300">Function
              <select value={functionName} onChange={(event) => { const nextFunction = functionChoices.find((fn) => fn.name === event.target.value); setFunctionName(event.target.value); setArgumentValues(initialArguments(nextFunction?.parameters)); resetOutput(); }} className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100">
                {functionChoices.map((fn) => <option key={fn.name} value={fn.name}>{fn.name}</option>)}
              </select>
            </label>
            {selectedFunction && <div className="mb-3 rounded-xl bg-violet-50/70 px-3 py-2.5 dark:bg-violet-500/10">
              <p className="font-mono text-[11px] font-semibold leading-5 text-violet-900 dark:text-violet-200">{selectedFunction.signature}</p>
              <p className="mt-1 text-xs leading-5 text-violet-900/80 dark:text-violet-200/80">{selectedFunction.description}</p>
              {Object.keys((selectedFunction.parameters.properties as Record<string, unknown> | undefined) ?? {}).length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">
                {Object.entries((selectedFunction.parameters.properties as Record<string, Record<string, unknown>> | undefined) ?? {}).map(([name, schema]) => {
                  const required = Array.isArray(selectedFunction.parameters.required) && selectedFunction.parameters.required.includes(name);
                  const type = Array.isArray(schema.enum) ? schema.enum.map(String).join(" | ") : typeof schema.type === "string" ? schema.type : "value";
                  return <span key={name} title={typeof schema.description === "string" ? schema.description : undefined} className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] ${required ? "border-violet-200 bg-white text-violet-800 dark:border-violet-400/20 dark:bg-zinc-900 dark:text-violet-200" : "border-zinc-200 bg-white/70 text-zinc-500 dark:border-zinc-700 dark:bg-zinc-900/70 dark:text-zinc-400"}`}>{name}: {type}{required ? " · required" : " · optional"}</span>;
                })}
              </div>}
            </div>}
            {selectedFunction && Object.keys(propertiesOf(selectedFunction.parameters)).length > 0 && <div className="mb-4 space-y-3">
              <div className="flex items-center justify-between"><span className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Function inputs</span><button type="button" onClick={() => setArgumentValues(initialArguments(selectedFunction.parameters))} className="text-[11px] text-violet-600 hover:underline dark:text-violet-300">Reset fields</button></div>
              {renderFields(selectedFunction.parameters, argumentValues)}
            </div>}
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={() => void runFunction()} disabled={loading || running || !skillId || !functionName} className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-violet-600 px-3 py-2.5 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:cursor-wait disabled:opacity-50">{running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4 fill-current" />}{running ? "Running…" : "Run function"}</button>
              <button type="button" onClick={resetOutput} disabled={running} title="Clear output" className="grid h-10 w-10 place-items-center rounded-xl border border-zinc-200 text-zinc-500 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800"><RotateCcw className="h-4 w-4" /></button>
            </div>
          </>}
          <p className="mt-4 text-[11px] leading-4 text-zinc-400">Local code skills run through Dione’s skill bridge. Image creation uses the endpoint configured in Settings.</p>
        </section>

        <section className="min-h-[520px] rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70">
          <div className="mb-4 flex items-center gap-2 border-b border-zinc-100 pb-3 dark:border-zinc-800"><Sparkles className="h-4 w-4 text-violet-500" /><h2 className="text-sm font-semibold">Live GUI output</h2>{running && <span className="ml-auto text-xs text-violet-500">Streaming</span>}</div>
          {!artifacts.length && !progress.length && !result && !error && <div className="flex min-h-[420px] flex-col items-center justify-center text-center"><span className="grid h-12 w-12 place-items-center rounded-2xl bg-violet-100 text-violet-600 dark:bg-violet-500/10 dark:text-violet-300"><Code2 className="h-5 w-5" /></span><p className="mt-3 text-sm font-medium">Nothing has run yet</p><p className="mt-1 max-w-sm text-xs leading-5 text-zinc-500">Choose a function and arguments, then run it. `gui.link`, `gui.html`, images, videos, and progress events show up here directly.</p></div>}
          {progress.length > 0 && <div className="mb-3 space-y-1 rounded-xl bg-zinc-50 px-3 py-2 dark:bg-zinc-950">{progress.map((message, index) => <p key={`${message}-${index}`} className="text-xs text-zinc-500">{message}</p>)}</div>}
          {error && <p role="alert" className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700 dark:border-rose-500/20 dark:bg-rose-500/10 dark:text-rose-300">{error}</p>}
          <SkillArtifacts artifacts={artifacts} />
          {result && <details open className="mt-4 rounded-xl border border-zinc-200 dark:border-zinc-700"><summary className="cursor-pointer px-3 py-2 text-xs font-medium text-zinc-600 dark:text-zinc-300">Function return value</summary><pre className="max-h-80 overflow-auto border-t border-zinc-100 px-3 py-2.5 text-xs leading-5 text-zinc-700 dark:border-zinc-800 dark:text-zinc-300">{result}</pre></details>}
        </section>
      </div>
    </main>
  );
}
