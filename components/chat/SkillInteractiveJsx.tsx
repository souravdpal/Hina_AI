"use client";

import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Check, Loader2, Send } from "lucide-react";
import type { SkillGuiArtifact, SkillJsxNode } from "@/interface/chat";
import { ProtectedImage } from "./ProtectedImage";
import { SkillChart } from "./SkillChart";

type Props = { artifact: SkillGuiArtifact; active?: boolean };
type Fields = Record<string, string>;

const allowed = new Set(["div", "section", "article", "h1", "h2", "h3", "p", "span", "strong", "em", "small", "ul", "ol", "li", "label", "button", "input", "textarea", "img", "chart"]);

function plainText(node: SkillJsxNode | string): string {
  return typeof node === "string" ? node : (node.children ?? []).map(plainText).join("");
}

function actionLabel(node: SkillJsxNode | string, action: string): string {
  if (typeof node === "string") return "";
  if (node.type === "button" && node.props?.value === action) return plainText(node).trim();
  for (const child of node.children ?? []) {
    const label = actionLabel(child, action);
    if (label) return label;
  }
  return "";
}

function collectRequired(node: SkillJsxNode | string, names: Set<string>) {
  if (typeof node === "string") return;
  if ((node.type === "input" || node.type === "textarea") && node.props?.required && node.props.name) names.add(node.props.name);
  node.children?.forEach((child) => collectRequired(child, names));
}

function initialFieldValues(node: SkillJsxNode | string | undefined, fields: Fields = {}): Fields {
  if (!node || typeof node === "string") return fields;
  const props = node.props ?? {};
  if ((node.type === "input" || node.type === "textarea") && props.name) {
    if (typeof props.value === "string") fields[props.name] = props.value;
    else if (node.type === "input" && props.type === "range") fields[props.name] = String(props.min ?? 0);
  }
  node.children?.forEach((child) => initialFieldValues(child, fields));
  return fields;
}

function renderNode(node: SkillJsxNode | string, path: string, fields: Fields, setFields: (name: string, value: string) => void, submit: (action: string) => void, busy: boolean): ReactNode {
  if (typeof node === "string") return node;
  if (!allowed.has(node.type)) return null;
  const props = node.props ?? {};
  const children = (node.children ?? []).map((child, index) => renderNode(child, `${path}.${index}`, fields, setFields, submit, busy));
  switch (node.type) {
    case "div": return <div key={path} className={props.layout === "row" ? "flex flex-wrap items-center justify-between gap-3" : props.layout === "grid" ? "grid gap-2 sm:grid-cols-2" : "min-w-0 flex-1 space-y-1"}>{children}</div>;
    case "section": return <div key={path} className="space-y-3">{children}</div>;
    case "article": return <article key={path} className="rounded-xl border border-zinc-200 bg-zinc-50/80 p-3 dark:border-zinc-800 dark:bg-zinc-900/70">{children}</article>;
    case "h1": return <h2 key={path} className="text-lg font-semibold tracking-tight text-zinc-950 dark:text-white">{children}</h2>;
    case "h2": return <h3 key={path} className="text-base font-semibold text-zinc-950 dark:text-white">{children}</h3>;
    case "h3": return <h4 key={path} className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{children}</h4>;
    case "p": return <p key={path} className="text-sm leading-6 text-zinc-600 dark:text-zinc-300">{children}</p>;
    case "span": return <span key={path}>{children}</span>;
    case "strong": return <strong key={path} className="block truncate font-semibold text-zinc-900 dark:text-zinc-100">{children}</strong>;
    case "em": return <em key={path}>{children}</em>;
    case "small": return <small key={path} className="block truncate text-xs text-zinc-500 dark:text-zinc-400">{children}</small>;
    case "ul": return <ul key={path} className="list-disc space-y-1 pl-5 text-sm">{children}</ul>;
    case "ol": return <ol key={path} className="list-decimal space-y-1 pl-5 text-sm">{children}</ol>;
    case "li": return <li key={path}>{children}</li>;
    case "label": return <label key={path} className="block space-y-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300">{children}</label>;
    case "chart": return <SkillChart key={path} {...props} selectedIndex={props.highlightField && fields[props.highlightField] !== undefined ? Number(fields[props.highlightField]) : -1} />;
    case "input": {
      const name = props.name || `field-${path}`;
      const inputType = props.type === "number" || props.type === "email" || props.type === "range" ? props.type : "text";
      const initialValue = inputType === "range" ? String(props.value ?? props.min ?? 0) : props.value ?? "";
      const inputClass = inputType === "range"
        ? "h-2 w-full cursor-pointer accent-violet-600 disabled:cursor-wait"
        : "w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm text-zinc-900 outline-none transition focus:border-violet-400 focus:ring-2 focus:ring-violet-400/15 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100";
      return <input key={path} type={inputType} name={name} aria-label={name} placeholder={props.placeholder} min={props.min} max={props.max} step={props.step} value={fields[name] ?? initialValue} required={props.required} disabled={busy} onChange={(event) => setFields(name, event.target.value)} className={inputClass} />;
    }
    case "textarea": {
      const name = props.name || `field-${path}`;
      return <textarea key={path} name={name} placeholder={props.placeholder} rows={props.rows ?? 3} required={props.required} disabled={busy} value={fields[name] ?? props.value ?? ""} onChange={(event) => setFields(name, event.target.value)} className="w-full resize-y rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm leading-5 text-zinc-900 outline-none transition focus:border-violet-400 focus:ring-2 focus:ring-violet-400/15 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100" />;
    }
    case "img": return props.src ? (
      <span key={path} className="relative block aspect-video w-32 shrink-0 overflow-hidden rounded-lg bg-zinc-200 dark:bg-zinc-800 sm:w-36">
        <ProtectedImage src={props.src} alt={props.alt || "Video thumbnail"} openOnClick={false} className="h-full w-full object-cover" fallbackClassName="h-full w-full" />
        {props.value && <span className="pointer-events-none absolute bottom-1 right-1 rounded bg-black/80 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-white">{props.value}</span>}
      </span>
    ) : null;
    case "button": {
      const action = props.value || plainText(node).trim() || "continue";
      const isSecondary = /^(?:skip|cancel|dismiss)$/i.test(action);
      return (
        <button
          key={path}
          type="button"
          disabled={busy || props.disabled}
          onClick={() => submit(action)}
          className={
            isSecondary
              ? "inline-flex min-h-9 shrink-0 items-center justify-center rounded-xl border border-zinc-200 bg-white px-3.5 py-1.5 text-xs font-medium text-zinc-600 transition hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 disabled:cursor-wait disabled:opacity-55 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
              : "inline-flex min-h-9 shrink-0 items-center justify-center rounded-xl border border-violet-200 bg-violet-50 px-3.5 py-1.5 text-xs font-medium text-violet-800 shadow-sm transition hover:border-violet-300 hover:bg-violet-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 disabled:cursor-wait disabled:opacity-55 dark:border-violet-500/25 dark:bg-violet-500/10 dark:text-violet-200 dark:hover:bg-violet-500/20"
          }
        >
          {children}
        </button>
      );
    }
    default: return null;
  }
}

export function SkillInteractiveJsx({ artifact, active = true }: Props) {
  const [fields, setFieldsState] = useState<Fields>(() => initialFieldValues(artifact.tree));
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState("");
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState("");
  const isClosed = !active || expired;
  const [collapsed, setCollapsed] = useState(isClosed);
  const [dismissed, setDismissed] = useState(false);
  const required = useMemo(() => {
    const names = new Set<string>();
    if (artifact.tree) collectRequired(artifact.tree, names);
    return [...names];
  }, [artifact.tree]);
  const tree = artifact.tree;

  const setFields = (name: string, value: string) => setFieldsState((previous) => ({ ...previous, [name]: value }));
  const sendAction = async (action: string) => {
    if (!artifact.runId || !artifact.requestId || !tree || busy || submitted || !active || expired) return;
    if (action === "submit" && required.some((name) => !fields[name]?.trim())) {
      setError("Fill in the required answer first.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/skills/interaction", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runId: artifact.runId, requestId: artifact.requestId, value: { action, fields } }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (response.status === 409) {
        setExpired(true);
        return;
      }
      if (!response.ok) throw new Error(body.error || "Could not send this response.");
      setSubmitted(required.length ? fields[required[0]]?.trim() || action : actionLabel(tree, action) || "Choice sent");
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : "Could not send this response.";
      if (/no longer waiting/i.test(msg)) {
        setExpired(true);
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  if (dismissed || !tree) return null;
  if (submitted) {
    return (
      <section className="col-span-full overflow-hidden rounded-2xl border border-violet-200/80 bg-white shadow-sm dark:border-violet-500/20 dark:bg-zinc-950">
        <div className="flex items-center gap-2 px-4 py-3">
          <Check className="h-4 w-4 shrink-0 text-emerald-500" />
          <p className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-800 dark:text-zinc-100">{submitted}</p>
          <span className="text-[11px] text-zinc-500 dark:text-zinc-400">Sent to Dione</span>
        </div>
      </section>
    );
  }
  return (
    <section
      aria-disabled={isClosed}
      className={`col-span-full overflow-hidden rounded-2xl border border-violet-200/80 bg-white shadow-sm transition-opacity duration-300 dark:border-violet-500/20 dark:bg-zinc-950 ${
        isClosed ? "opacity-75" : ""
      }`}
    >
      <header className="flex items-center gap-2 border-b border-zinc-100 bg-zinc-50/80 px-4 py-2.5 dark:border-zinc-800 dark:bg-zinc-900/70">
        <span className={`h-2 w-2 rounded-full ${isClosed ? "bg-zinc-400" : "bg-violet-500"}`} />
        <h3 className="truncate text-xs font-semibold text-zinc-700 dark:text-zinc-200">{artifact.label || "Dione has a question"}</h3>
        <div className="ml-auto flex items-center gap-1.5">
          {isClosed && <span className="text-[11px] text-zinc-400 dark:text-zinc-500">Closed</span>}
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? "Expand card" : "Collapse card"}
            className="hina-chip rounded-full px-2 py-0.5 text-[11px] opacity-75 hover:opacity-100"
          >
            {collapsed ? "▾" : "▴"}
          </button>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label="Close card"
            className="hina-chip h-6 w-6 rounded-full text-xs opacity-75 hover:opacity-100"
          >
            ×
          </button>
        </div>
      </header>
      <div className="space-y-3 p-4">
        {!collapsed && renderNode(tree, "root", fields, setFields, (action) => { if (String((action as { value?: unknown })?.value ?? "").toLowerCase() === "skip") { setCollapsed(true); } void sendAction(action); }, busy || Boolean(submitted) || isClosed)}
        {!collapsed && error && !isClosed && <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}
        {busy && <p className="inline-flex items-center gap-2 text-xs text-violet-600 dark:text-violet-300"><Loader2 className="h-3.5 w-3.5 animate-spin" />Sending your answer to Dione…</p>}
      </div>
    </section>
  );
}
