"use client";

import React, { useState } from "react";
import { Check, Copy, Sigma } from "lucide-react";
import { isImageUrl, LinkArtifacts } from "./LinkArtifacts";
import { imageResultMatches } from "@/lib/ai/image-relevance";
import { ProtectedImage } from "./ProtectedImage";
import { HtmlArtifactPreview } from "./HtmlArtifactPreview";

const LATEX_SYMBOLS: Record<string, string> = {
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ε",
  varepsilon: "ε",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  vartheta: "ϑ",
  iota: "ι",
  kappa: "κ",
  lambda: "λ",
  mu: "μ",
  nu: "ν",
  xi: "ξ",
  pi: "π",
  rho: "ρ",
  sigma: "σ",
  tau: "τ",
  upsilon: "υ",
  phi: "φ",
  varphi: "φ",
  chi: "χ",
  psi: "ψ",
  omega: "ω",
  Gamma: "Γ",
  Delta: "Δ",
  Theta: "Θ",
  Lambda: "Λ",
  Xi: "Ξ",
  Pi: "Π",
  Sigma: "Σ",
  Phi: "Φ",
  Psi: "Ψ",
  Omega: "Ω",
  pm: "±",
  mp: "∓",
  times: "×",
  div: "÷",
  cdot: "·",
  ast: "∗",
  star: "⋆",
  leq: "≤",
  le: "≤",
  geq: "≥",
  ge: "≥",
  neq: "≠",
  ne: "≠",
  approx: "≈",
  equiv: "≡",
  propto: "∝",
  sim: "∼",
  infty: "∞",
  partial: "∂",
  nabla: "∇",
  sum: "∑",
  prod: "∏",
  int: "∫",
  iint: "∬",
  oint: "∮",
  lim: "lim",
  sin: "sin",
  cos: "cos",
  tan: "tan",
  log: "log",
  ln: "ln",
  exp: "exp",
  to: "→",
  rightarrow: "→",
  leftarrow: "←",
  leftrightarrow: "↔",
  Rightarrow: "⇒",
  Leftarrow: "⇐",
  Leftrightarrow: "⇔",
  forall: "∀",
  exists: "∃",
  in: "∈",
  notin: "∉",
  subset: "⊂",
  subseteq: "⊆",
  cup: "∪",
  cap: "∩",
  emptyset: "∅",
  therefore: "∴",
  because: "∵",
  degree: "°",
};

function readBracedGroup(input: string, start: number): { content: string; nextIndex: number } {
  if (input[start] !== "{") {
    return { content: input[start] ?? "", nextIndex: start + 1 };
  }
  let depth = 0;
  let i = start;
  while (i < input.length) {
    if (input[i] === "{") depth++;
    else if (input[i] === "}") {
      depth--;
      if (depth === 0) {
        return { content: input.slice(start + 1, i), nextIndex: i + 1 };
      }
    }
    i++;
  }
  return { content: input.slice(start + 1), nextIndex: input.length };
}

function renderLatexAst(expr: string, keyPrefix = "m"): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let i = 0;
  let k = 0;

  const cleaned = expr
    .replace(/\\left\s*([(\[{|.])/g, "$1")
    .replace(/\\right\s*([)\]}|.])/g, "$1")
    .replace(/\\,|\\;|\\:|\\quad|\\qquad/g, " ");

  while (i < cleaned.length) {
    const ch = cleaned[i];

    if (ch === "\\") {
      const rest = cleaned.slice(i + 1);
      const cmdMatch = rest.match(/^([a-zA-Z]+)/);
      if (cmdMatch) {
        const cmd = cmdMatch[1];
        i += 1 + cmd.length;

        if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac") {
          while (cleaned[i] === " ") i++;
          const num = readBracedGroup(cleaned, i);
          i = num.nextIndex;
          while (cleaned[i] === " ") i++;
          const den = readBracedGroup(cleaned, i);
          i = den.nextIndex;
          nodes.push(
            <span
              key={`${keyPrefix}-frac-${k++}`}
              className="inline-flex flex-col items-center align-middle mx-1 leading-tight"
            >
              <span className="px-1 text-[0.86em] border-b border-current pb-0.5">
                {renderLatexAst(num.content, `${keyPrefix}-n-${k}`)}
              </span>
              <span className="px-1 text-[0.86em] pt-0.5">
                {renderLatexAst(den.content, `${keyPrefix}-d-${k}`)}
              </span>
            </span>
          );
          continue;
        }

        if (cmd === "sqrt") {
          while (cleaned[i] === " ") i++;
          const inner = readBracedGroup(cleaned, i);
          i = inner.nextIndex;
          nodes.push(
            <span key={`${keyPrefix}-sqrt-${k++}`} className="inline-flex items-baseline mx-0.5">
              <span className="mr-0.5 font-normal">√</span>
              <span className="border-t border-current px-0.5">
                {renderLatexAst(inner.content, `${keyPrefix}-sq-${k}`)}
              </span>
            </span>
          );
          continue;
        }

        if (cmd === "text" || cmd === "mathrm" || cmd === "mathbf") {
          while (cleaned[i] === " ") i++;
          const inner = readBracedGroup(cleaned, i);
          i = inner.nextIndex;
          nodes.push(
            <span
              key={`${keyPrefix}-txt-${k++}`}
              className={`not-italic font-sans ${cmd === "mathbf" ? "font-bold" : ""}`}
            >
              {inner.content}
            </span>
          );
          continue;
        }

        if (LATEX_SYMBOLS[cmd]) {
          const isWordOp = ["lim", "sin", "cos", "tan", "log", "ln", "exp"].includes(cmd);
          nodes.push(
            <span
              key={`${keyPrefix}-sym-${k++}`}
              className={isWordOp ? "not-italic font-medium mx-0.5" : "not-italic mx-[0.05em]"}
            >
              {LATEX_SYMBOLS[cmd]}
            </span>
          );
          continue;
        }

        nodes.push(<span key={`${keyPrefix}-unk-${k++}`}>{cmd}</span>);
        continue;
      }

      // Escaped single char like \{ or \%
      nodes.push(<span key={`${keyPrefix}-esc-${k++}`}>{cleaned[i + 1] ?? ""}</span>);
      i += 2;
      continue;
    }

    if (ch === "^" || ch === "_") {
      const isSup = ch === "^";
      i++;
      while (cleaned[i] === " ") i++;
      const group = readBracedGroup(cleaned, i);
      i = group.nextIndex;
      const Tag = isSup ? "sup" : "sub";
      nodes.push(
        <Tag
          key={`${keyPrefix}-${isSup ? "sup" : "sub"}-${k++}`}
          className="text-[0.72em] leading-none"
        >
          {renderLatexAst(group.content, `${keyPrefix}-s-${k}`)}
        </Tag>
      );
      continue;
    }

    if (ch === "{" || ch === "}") {
      i++;
      continue;
    }

    // Group plain characters
    let plainEnd = i + 1;
    while (
      plainEnd < cleaned.length &&
      !["\\", "^", "_", "{", "}"].includes(cleaned[plainEnd])
    ) {
      plainEnd++;
    }
    nodes.push(
      <span key={`${keyPrefix}-p-${k++}`}>{cleaned.slice(i, plainEnd)}</span>
    );
    i = plainEnd;
  }

  return nodes;
}

function MathInline({ tex }: { tex: string }) {
  return (
    <span
      title={tex}
      className="inline-flex items-baseline rounded-md bg-zinc-100/90 dark:bg-zinc-800/90 border border-zinc-200/80 dark:border-zinc-700/70 px-1.5 py-0.5 mx-0.5 font-serif italic text-[0.95em] text-zinc-900 dark:text-zinc-100 align-baseline"
    >
      {renderLatexAst(tex)}
    </span>
  );
}

function MathBlock({ tex }: { tex: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(tex.trim());
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  return (
    <div className="group relative my-3 rounded-xl border border-zinc-200 dark:border-zinc-700/80 bg-zinc-50/80 dark:bg-zinc-900/80 px-4 py-3.5 overflow-x-auto">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <span className="inline-flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
          <Sigma className="h-3 w-3" />
          LaTeX
        </span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label="Copy LaTeX expression"
          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 transition-colors"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <div className="text-center font-serif italic text-base sm:text-lg text-zinc-900 dark:text-zinc-50 py-1 whitespace-nowrap">
        {renderLatexAst(tex.trim(), "blk")}
      </div>
    </div>
  );
}

const CODE_KEYWORDS = new Set([
  "def", "class", "return", "import", "from", "as", "if", "elif", "else", "for", "while",
  "break", "continue", "try", "except", "finally", "with", "raise", "pass", "lambda", "yield",
  "async", "await", "and", "or", "not", "in", "is", "True", "False", "None", "self",
  "const", "let", "var", "function", "export", "default", "type", "interface", "extends",
  "implements", "new", "this", "typeof", "instanceof", "switch", "case", "throw", "catch",
  "true", "false", "null", "undefined", "void", "enum", "public", "private", "readonly",
  "sudo", "cd", "ls", "cat", "echo", "mkdir", "rm", "cp", "mv", "grep", "sed", "awk",
  "pip", "pip3", "uv", "npm", "npx", "pnpm", "python", "python3", "node", "git", "curl",
  "SELECT", "FROM", "WHERE", "INSERT", "INTO", "UPDATE", "DELETE", "CREATE", "TABLE",
  "JOIN", "ORDER", "BY", "GROUP", "LIMIT", "AS", "AND", "OR", "NOT", "NULL",
]);

function highlightCodeLine(line: string, isShell: boolean): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const pattern =
    /(\/\/[^\n]*|#[^\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|@[a-zA-Z_]\w*|\b\d+(?:\.\d+)?\b|\b[a-zA-Z_]\w*(?=\s*\()|\b[a-zA-Z_]\w*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(line.slice(lastIndex, match.index));
    }
    const tok = match[0];
    let cls = "text-[#e3e3e3]";
    if (tok.startsWith("#") || tok.startsWith("//")) {
      cls = "text-[#7f848e] italic";
    } else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith("`")) {
      cls = "text-[#98c379]";
    } else if (tok.startsWith("@")) {
      cls = "text-[#e5c07b]";
    } else if (/^\d/.test(tok)) {
      cls = "text-[#d19a66]";
    } else if (CODE_KEYWORDS.has(tok) || (isShell && /^(?:install|run|build|exec|test|clone|pull|push)$/.test(tok))) {
      cls = "text-[#c678dd] font-medium";
    } else if (line[match.index + tok.length] === "(") {
      cls = "text-[#61afef]";
    }
    tokens.push(
      <span key={key++} className={cls}>
        {tok}
      </span>,
    );
    lastIndex = match.index + tok.length;
  }

  if (lastIndex < line.length) {
    tokens.push(line.slice(lastIndex));
  }
  return tokens;
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const lang = (language || "code").toLowerCase();
  const isShell = /^(?:bash|sh|shell|zsh|console)$/.test(lang);
  const lines = code.replace(/\n$/, "").split("\n");
  const showLineNumbers = lines.length > 2;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="my-4 overflow-hidden rounded-2xl border border-white/[0.08] bg-[#1e1f20] text-[#e3e3e3] shadow-sm">
      <div className="flex items-center justify-between border-b border-white/[0.06] bg-[#282a2c] px-4 py-2 text-xs text-zinc-300">
        <span className="font-mono text-[11px] font-medium lowercase tracking-wide text-zinc-300">
          {lang}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium text-zinc-300 hover:bg-white/10 hover:text-white transition-colors"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          <span>{copied ? "Copied" : "Copy code"}</span>
        </button>
      </div>
      <div className="overflow-x-auto py-3.5 text-[13px] leading-6 font-mono chat-scroll">
        <table className="w-full border-collapse">
          <tbody>
            {lines.map((line, i) => (
              <tr key={i} className="hover:bg-white/[0.03]">
                {showLineNumbers && (
                  <td className="w-10 select-none pl-4 pr-3 text-right align-top text-[11px] leading-6 text-zinc-500/80 tabular-nums">
                    {i + 1}
                  </td>
                )}
                <td className={`${showLineNumbers ? "pr-4" : "px-4"} whitespace-pre align-top`}>
                  {line.length ? highlightCodeLine(line, isShell) : " "}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function isHtmlSnippet(language: string, code: string) {
  const trimmed = code.trim();
  if (!trimmed || code.length > 50_000) return false;
  const lang = language.trim().toLowerCase();
  if (/^(?:html?|xhtml|svg)$/.test(lang)) return true;
  if (lang === "xml") {
    return /^(?:<\?xml\b[\s\S]*?)?<(?:svg|!doctype\s+html|html|div|section|main)\b/i.test(trimmed);
  }
  if (lang) return false;
  return /^(?:<!doctype\s+html\b|<html\b|<(?:body|main|section|article|div|header|footer|form|table|ul|ol|svg)\b)/i.test(trimmed)
    && /<\/[a-z][\w:-]*\s*>/i.test(trimmed);
}

/**
 * Renders inline markdown + **bold** regex + explicit $...$ / \(...\) math
 * + guessed un-delimited LaTeX commands (e.g., \frac{...}{...}, \sum_{...}^{...}).
 */
const galleryImageClass = "h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]";

function renderInline(text: string, keyPrefix = "in", imageClassName?: string, imageSubject?: string): React.ReactNode[] {
  // Split out inline code, explicit math ($...$ or \(...\)), and guessed LaTeX expressions first
  const tokenRegex =
    /(`[^`\n]+`|\$[^$\n]+?\$|\\\([^)\n]+?\\\)|\\(?:frac|dfrac|sqrt|sum|int|lim|prod)\s*(?:_\{[^}]+\})?(?:\^\{[^}]+\})?(?:\{[^}]*\}){0,2}(?:\([^)]*\))?(?:\s*[=<>+\-*/]\s*[^\s,;]+)*|\\(?:alpha|beta|gamma|delta|theta|pi|sigma|lambda|omega|Delta|Sigma|Omega|infty|approx|neq|leq|geq|pm|times|cdot|to|rightarrow|Rightarrow)\b)/g;

  const segments: React.ReactNode[] = [];
  let lastIdx = 0;
  let segKey = 0;

  for (const match of text.matchAll(tokenRegex)) {
    const idx = match.index ?? 0;
    if (idx > lastIdx) {
      segments.push(...renderTextFormatting(text.slice(lastIdx, idx), `${keyPrefix}-t-${segKey++}`, imageClassName, imageSubject));
    }

    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      segments.push(
        <code
          key={`${keyPrefix}-code-${segKey++}`}
          className="rounded-md bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 font-mono text-[0.86em] text-rose-600 dark:text-rose-400 border border-zinc-200/70 dark:border-zinc-700/60"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("$") && token.endsWith("$")) {
      segments.push(<MathInline key={`${keyPrefix}-math-${segKey++}`} tex={token.slice(1, -1)} />);
    } else if (token.startsWith("\\(") && token.endsWith("\\)")) {
      segments.push(<MathInline key={`${keyPrefix}-mathp-${segKey++}`} tex={token.slice(2, -2)} />);
    } else {
      // Guessed LaTeX expression
      segments.push(<MathInline key={`${keyPrefix}-guess-${segKey++}`} tex={token} />);
    }

    lastIdx = idx + token.length;
  }

  if (lastIdx < text.length) {
    segments.push(...renderTextFormatting(text.slice(lastIdx), `${keyPrefix}-t-${segKey++}`, imageClassName, imageSubject));
  }

  return segments;
}

/**
 * Applies regex for **bold** (required), ***bold italic***, *italic*,
 * linked markdown images [![alt](image-url)](source-url), markdown images
 * ![alt](url), markdown links [text](url), and bare URLs.
 */
function trimUrlPunctuation(rawUrl: string) {
  let cleanUrl = rawUrl.replace(/[.,;!?]+$/, "");
  while (cleanUrl.endsWith(")")) {
    const opens = (cleanUrl.match(/\(/g) ?? []).length;
    const closes = (cleanUrl.match(/\)/g) ?? []).length;
    if (closes <= opens) break;
    cleanUrl = cleanUrl.slice(0, -1);
  }
  return { cleanUrl, trailing: rawUrl.slice(cleanUrl.length) };
}

function renderTextFormatting(text: string, keyPrefix: string, imageClassName?: string, imageSubject?: string): React.ReactNode[] {
  const formatRegex =
    /(\*\*\*(.+?)\*\*\*|\*\*(.+?)\*\*|\*([^*\n]+?)\*|!\[([^\]]*)\]\((https?:\/\/(?:[^()\s]|\([^()\s]*\))+|\/[^\s)]*)\)|\[(?!\!\[)([^\]]+)\]\((https?:\/\/(?:[^()\s]|\([^()\s]*\))+|\/[^\s)]*)\)|(https?:\/\/(?:[^()\s]|\([^()\s]*\))+)|\[!\[([^\]]*)\]\((https?:\/\/(?:[^()\s]|\([^()\s]*\))+|\/[^\s)]*)\)\]\((https?:\/\/(?:[^()\s]|\([^()\s]*\))+|\/[^\s)]*)\))/g;

  const out: React.ReactNode[] = [];
  let lastIndex = 0;
  let k = 0;
  const pushText = (value: string) => {
    if (value) out.push(<React.Fragment key={`${keyPrefix}-text-${k++}`}>{value}</React.Fragment>);
  };

  for (const match of text.matchAll(formatRegex)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      pushText(text.slice(lastIndex, idx));
    }

    if (match[12]) {
      // Consume the complete linked-image syntax as one unit. Otherwise the
      // image renders but the outer `](source-url)` leaks into the chat text.
      // Keep the image preview/lightbox behavior; the source URL is metadata,
      // not visible message content.
      if (imageSubject && !imageResultMatches(imageSubject, { title: match[10] || "", url: match[11], imageUrl: match[11] })) {
        lastIndex = idx + match[0].length;
        continue;
      }
      out.push(
        <ProtectedImage
          key={`${keyPrefix}-linked-imgref-${k++}`}
          src={match[11]}
          alt={match[10] || "Image in Dione's response"}
          recoveryQuery={imageSubject}
          className={imageClassName ?? "my-2 inline-block max-h-[420px] w-auto max-w-full rounded-2xl border border-zinc-200 object-contain align-middle shadow-sm dark:border-zinc-800"}
          fallbackClassName={imageClassName ? "h-full w-full" : "my-2 inline-flex h-40 w-56 rounded-2xl"}
          inline
        />
      );
    } else if (match[2]) {
      out.push(
        <strong key={`${keyPrefix}-bi-${k++}`} className="font-semibold italic text-zinc-950 dark:text-white">
          {match[2]}
        </strong>
      );
    } else if (match[3]) {
      // Regex match for **anything inside two stars**
      out.push(
        <strong key={`${keyPrefix}-b-${k++}`} className="font-semibold text-zinc-950 dark:text-white">
          {match[3]}
        </strong>
      );
    } else if (match[4]) {
      out.push(
        <em key={`${keyPrefix}-i-${k++}`} className="italic">
          {match[4]}
        </em>
      );
    } else if (match[6]) {
      if (imageSubject && !imageResultMatches(imageSubject, { title: match[5] || "", url: match[6], imageUrl: match[6] })) {
        pushText(match[5] || "");
        lastIndex = idx + match[0].length;
        continue;
      }
      // Keep image markdown at its authored position in the reply.
      out.push(
        <ProtectedImage
          key={`${keyPrefix}-imgref-${k++}`}
          src={match[6]}
          alt={match[5] || "Image in Dione's response"}
          recoveryQuery={imageSubject}
          className={imageClassName ?? "my-2 inline-block max-h-[420px] w-auto max-w-full rounded-2xl border border-zinc-200 object-contain align-middle shadow-sm dark:border-zinc-800"}
          fallbackClassName={imageClassName ? "h-full w-full" : "my-2 inline-flex h-40 w-56 rounded-2xl"}
          inline
        />
      );
    } else if (match[7] && match[8]) {
      if (isImageUrl(match[8])) {
        if (imageSubject && !imageResultMatches(imageSubject, { title: match[7], url: match[8], imageUrl: match[8] })) {
          out.push(match[7]);
          lastIndex = idx + match[0].length;
          continue;
        }
        out.push(<ProtectedImage key={`${keyPrefix}-linkedimage-${k++}`} src={match[8]} alt={match[7]} recoveryQuery={imageSubject} className={imageClassName ?? "my-2 inline-block max-h-[420px] w-auto max-w-full rounded-2xl border border-zinc-200 object-contain align-middle shadow-sm dark:border-zinc-800"} fallbackClassName={imageClassName ? "h-full w-full" : "my-2 inline-flex h-40 w-56 rounded-2xl"} inline />);
      } else out.push(
        <a
          key={`${keyPrefix}-a-${k++}`}
          href={match[8]}
          target="_blank"
          rel="noopener noreferrer"
          className="underline decoration-zinc-400 underline-offset-2 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors"
        >
          {match[7]}
        </a>
      );
    } else if (match[9]) {
      const { cleanUrl, trailing } = trimUrlPunctuation(match[9]);
      if (isImageUrl(cleanUrl)) {
        if (imageSubject && !imageResultMatches(imageSubject, { title: "", url: cleanUrl, imageUrl: cleanUrl })) {
          lastIndex = idx + match[0].length;
          continue;
        }
        out.push(<React.Fragment key={`${keyPrefix}-bareimage-${k++}`}><ProtectedImage src={cleanUrl} alt="Image in Dione's response" recoveryQuery={imageSubject} className={imageClassName ?? "my-2 inline-block max-h-[420px] w-auto max-w-full rounded-2xl border border-zinc-200 object-contain align-middle shadow-sm dark:border-zinc-800"} fallbackClassName={imageClassName ? "h-full w-full" : "my-2 inline-flex h-40 w-56 rounded-2xl"} inline />{trailing}</React.Fragment>);
      } else out.push(
        <React.Fragment key={`${keyPrefix}-url-${k++}`}>
          <a
            href={cleanUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-zinc-400 underline-offset-2 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors break-all"
          >
            {cleanUrl}
          </a>
          {trailing}
        </React.Fragment>
      );
    }

    lastIndex = idx + match[0].length;
  }

  if (lastIndex < text.length) {
    pushText(text.slice(lastIndex));
  }

  return out;
}

function imageOnlyListItem(item: string): boolean {
  const text = item.trim();
  const urlPattern = "https?:\\/\\/(?:[^()\\s]|\\([^()\\s]*\\))+";
  const markdownImage = text.match(new RegExp(`^!\\[[^\\]]*\\]\\((${urlPattern})\\)$`, "i"));
  if (markdownImage) return true;
  const markdownLink = text.match(new RegExp(`^\\[[^\\]]+\\]\\((${urlPattern})\\)$`, "i"));
  if (markdownLink) return isImageUrl(markdownLink[1]);
  const { cleanUrl, trailing } = trimUrlPunctuation(text);
  const bareUrl = cleanUrl.match(/^https?:\/\/\S+$/i);
  return Boolean(bareUrl && !trailing && isImageUrl(bareUrl[0]));
}

function renderImageGrid(items: string[], key: string, imageSubject?: string) {
  return (
    <div key={key} className="my-3 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
      {items.map((item, idx) => (
        <div key={`${key}-${idx}`} className="group relative aspect-[4/3] overflow-hidden rounded-xl border border-zinc-200 bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900">
          {renderInline(item, `${key}-${idx}`, galleryImageClass, imageSubject)}
        </div>
      ))}
    </div>
  );
}

function renderListItems(items: string[], key: string, ordered: boolean, imageSubject?: string): React.ReactNode {
  if (items.length > 1 && items.every(imageOnlyListItem)) return renderImageGrid(items, `${key}-gallery`, imageSubject);

  const listItems: React.ReactNode[] = [];
  for (let index = 0; index < items.length;) {
    if (imageOnlyListItem(items[index])) {
      const start = index;
      while (index < items.length && imageOnlyListItem(items[index])) index++;
      const group = items.slice(start, index);
      if (group.length > 1) {
        listItems.push(<li key={`${key}-gallery-${start}`} className="list-none">{renderImageGrid(group, `${key}-gallery-${start}`, imageSubject)}</li>);
      } else {
        listItems.push(<li key={`${key}-item-${start}`}>{renderInline(group[0], `${key}-item-${start}`, undefined, imageSubject)}</li>);
      }
      continue;
    }
    listItems.push(<li key={`${key}-item-${index}`}>{renderInline(items[index], `${key}-item-${index}`, undefined, imageSubject)}</li>);
    index++;
  }

  const Tag = ordered ? "ol" : "ul";
  return <Tag key={key} className={`${ordered ? "list-decimal" : "list-disc"} my-1.5 ml-5 space-y-1 marker:text-zinc-400`}>{listItems}</Tag>;
}

function renderTable(lines: string[], keyPrefix: string, imageSubject?: string): React.ReactNode {
  const parseRow = (row: string) =>
    row
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim());

  const headers = parseRow(lines[0]);
  const rows = lines.slice(2).map(parseRow);

  return (
    <div key={keyPrefix} className="my-3 overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
      <table className="w-full border-collapse text-left text-sm">
        <thead className="bg-zinc-100/80 dark:bg-zinc-800/80 text-zinc-900 dark:text-zinc-100">
          <tr>
            {headers.map((h, i) => (
              <th key={i} className="px-3.5 py-2 font-semibold border-b border-zinc-200 dark:border-zinc-700">
                {renderInline(h, `${keyPrefix}-th-${i}`, undefined, imageSubject)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
          {rows.map((cells, rIdx) => (
            <tr key={rIdx} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/40 transition-colors">
              {cells.map((cell, cIdx) => (
                <td key={cIdx} className="px-3.5 py-2 text-zinc-700 dark:text-zinc-300">
                  {renderInline(cell, `${keyPrefix}-td-${rIdx}-${cIdx}`, undefined, imageSubject)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface RichMessageContentProps {
  content: string;
  isStreaming?: boolean;
  imageSubject?: string;
}

type ContentChunk =
  | { type: "markdown"; value: string }
  | { type: "raw-html"; label: string; value: string };

function extractBalancedTag(source: string, startIdx: number, tagName: string): number {
  const openRe = new RegExp(`<${tagName}\\b[^>]*>`, "gi");
  const closeRe = new RegExp(`</${tagName}\\s*>`, "gi");
  openRe.lastIndex = startIdx;
  const firstOpen = openRe.exec(source);
  if (!firstOpen || firstOpen.index !== startIdx) return -1;

  let depth = 1;
  let pos = openRe.lastIndex;
  while (depth > 0 && pos < source.length) {
    openRe.lastIndex = pos;
    closeRe.lastIndex = pos;
    const nextOpen = openRe.exec(source);
    const nextClose = closeRe.exec(source);
    if (!nextClose) return source.length;
    if (nextOpen && nextOpen.index < nextClose.index) {
      depth++;
      pos = openRe.lastIndex;
    } else {
      depth--;
      pos = closeRe.lastIndex;
    }
  }
  return pos;
}

function splitMarkdownAndRawVisuals(content: string): ContentChunk[] {
  const chunks: ContentChunk[] = [];
  const fenceOrRaw = /(```[\w-]*\n[\s\S]*?(?:```|$)|<(?:!doctype\s+html|html\b|svg\b|div\b[^>]*\bstyle=))/gi;
  let cursor = 0;

  while (cursor < content.length) {
    fenceOrRaw.lastIndex = cursor;
    const match = fenceOrRaw.exec(content);
    if (!match) {
      chunks.push({ type: "markdown", value: content.slice(cursor) });
      break;
    }
    const idx = match.index;
    if (idx > cursor) {
      chunks.push({ type: "markdown", value: content.slice(cursor, idx) });
    }
    const token = match[0];
    if (token.startsWith("```")) {
      chunks.push({ type: "markdown", value: token });
      cursor = idx + token.length;
      continue;
    }
    const tagMatch = token.match(/^<(!doctype\s+html|html|svg|div)/i);
    const tag = tagMatch ? tagMatch[1].toLowerCase() : "div";
    let endIdx = content.length;
    if (tag === "svg" || tag === "div" || tag === "html") {
      const balancedEnd = extractBalancedTag(content, idx, tag);
      if (balancedEnd > idx) endIdx = balancedEnd;
    } else {
      const htmlClose = content.slice(idx).search(/<\/html\s*>/i);
      if (htmlClose >= 0) endIdx = idx + htmlClose + 7;
    }
    chunks.push({
      type: "raw-html",
      label: tag === "svg" ? "SVG diagram preview" : "Visual preview",
      value: content.slice(idx, endIdx),
    });
    cursor = endIdx;
  }
  return chunks;
}

export function RichMessageContent({ content, isStreaming = false, imageSubject }: RichMessageContentProps) {
  if (!isStreaming && isHtmlSnippet("", content)) {
    const htmlArtifact = { kind: "html" as const, label: "HTML preview", content, height: 420 };
    return (
      <div className="space-y-2">
        <HtmlArtifactPreview artifact={htmlArtifact} />
        <details className="rounded-xl border border-zinc-200 dark:border-zinc-800">
          <summary className="cursor-pointer px-3 py-2 text-xs text-zinc-500 dark:text-zinc-400">View HTML source</summary>
          <div className="px-3 pb-3"><CodeBlock language="html" code={content} /></div>
        </details>
      </div>
    );
  }

  const rawChunks = splitMarkdownAndRawVisuals(content);
  const blockSplitter = /(```[\w-]*\n[\s\S]*?(?:```|$)|\$\$[\s\S]*?(?:\$\$|$)|\\\[[\s\S]*?(?:\\\]|$))/g;

  return (
    <div className="space-y-2 text-[15px] leading-relaxed break-words">
      {rawChunks.map((chunk, chunkIdx) => {
        if (chunk.type === "raw-html") {
          if (isStreaming) {
            return (
              <p key={`raw-stream-${chunkIdx}`} className="text-xs text-zinc-400 dark:text-zinc-500">
                Rendering visual…
              </p>
            );
          }
          return (
            <HtmlArtifactPreview
              key={`raw-html-${chunkIdx}`}
              artifact={{ kind: "html", label: chunk.label, content: chunk.value.trim(), height: 440 }}
            />
          );
        }

        const parts = chunk.value.split(blockSplitter);
        return (
          <React.Fragment key={`chunk-${chunkIdx}`}>
            {parts.map((part, partIdx) => {
              if (!part) return null;

              if (part.startsWith("```")) {
                const firstNewline = part.indexOf("\n");
                const language = firstNewline !== -1 ? part.slice(3, firstNewline).trim() : "";
                const rawCode = firstNewline !== -1 ? part.slice(firstNewline + 1) : part.slice(3);
                const code = rawCode.endsWith("```") ? rawCode.slice(0, -3).replace(/\n$/, "") : rawCode;
                const htmlArtifact = isHtmlSnippet(language, code)
                  ? { kind: "html" as const, label: language.toLowerCase() === "svg" || code.trim().startsWith("<svg") ? "SVG diagram preview" : "HTML preview", content: code, height: 440 }
                  : null;
                if (htmlArtifact && !isStreaming) {
                  return (
                    <div key={`code-${chunkIdx}-${partIdx}`} className="space-y-1.5">
                      <HtmlArtifactPreview artifact={htmlArtifact} />
                      <details className="rounded-xl border border-zinc-200 dark:border-zinc-800">
                        <summary className="cursor-pointer px-3 py-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                          View source ({language || "html"})
                        </summary>
                        <div className="px-3 pb-3">
                          <CodeBlock language={language} code={code} />
                        </div>
                      </details>
                    </div>
                  );
                }
                return <CodeBlock key={`code-${chunkIdx}-${partIdx}`} language={language} code={code} />;
              }

              if (part.startsWith("$$")) {
                const inner = part.endsWith("$$") && part.length > 2 ? part.slice(2, -2) : part.slice(2);
                return <MathBlock key={`mblk-${chunkIdx}-${partIdx}`} tex={inner} />;
              }

              if (part.startsWith("\\[")) {
                const inner = part.endsWith("\\]") ? part.slice(2, -2) : part.slice(2);
                return <MathBlock key={`mblk2-${chunkIdx}-${partIdx}`} tex={inner} />;
              }

              // Line-based markdown blocks
              const lines = part.split("\n");
              const renderedBlocks: React.ReactNode[] = [];
              let i = 0;

              while (i < lines.length) {
                const line = lines[i];
                const trimmed = line.trim();

                if (!trimmed) {
                  i++;
                  continue;
                }

                // Table detection
                if (
                  trimmed.startsWith("|") &&
                  i + 1 < lines.length &&
                  /^\|?\s*[-:| ]+\|/.test(lines[i + 1].trim())
                ) {
                  const tableLines: string[] = [lines[i], lines[i + 1]];
                  i += 2;
                  while (i < lines.length && lines[i].trim().startsWith("|")) {
                    tableLines.push(lines[i]);
                    i++;
                  }
                  renderedBlocks.push(renderTable(tableLines, `tbl-${chunkIdx}-${partIdx}-${i}`, imageSubject));
                  continue;
                }

                // Headings
                const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
                if (headingMatch) {
                  const level = headingMatch[1].length;
                  const headingClasses =
                    level === 1
                      ? "text-lg font-bold mt-3 mb-1 text-zinc-950 dark:text-white"
                      : level === 2
                        ? "text-base font-semibold mt-2.5 mb-1 text-zinc-900 dark:text-zinc-100"
                        : "text-[15px] font-semibold mt-2 mb-0.5 text-zinc-900 dark:text-zinc-100";
                  renderedBlocks.push(
                    <div key={`h-${chunkIdx}-${partIdx}-${i}`} className={headingClasses}>
                      {renderInline(headingMatch[2], `h-${chunkIdx}-${partIdx}-${i}`, undefined, imageSubject)}
                    </div>
                  );
                  i++;
                  continue;
                }

                // Horizontal rule
                if (/^[-*_]{3,}$/.test(trimmed)) {
                  renderedBlocks.push(
                    <hr key={`hr-${chunkIdx}-${partIdx}-${i}`} className="my-3 border-zinc-200 dark:border-zinc-800" />
                  );
                  i++;
                  continue;
                }

                // Blockquote
                if (trimmed.startsWith(">")) {
                  const quoteLines: string[] = [];
                  while (i < lines.length && lines[i].trim().startsWith(">")) {
                    quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
                    i++;
                  }
                  renderedBlocks.push(
                    <blockquote
                      key={`bq-${chunkIdx}-${partIdx}-${i}`}
                      className="my-2 border-l-2 border-indigo-500/70 pl-3.5 py-0.5 text-zinc-700 dark:text-zinc-300 bg-zinc-50/70 dark:bg-zinc-800/40 rounded-r-lg"
                    >
                      {renderInline(quoteLines.join(" "), `bq-${chunkIdx}-${partIdx}-${i}`, undefined, imageSubject)}
                    </blockquote>
                  );
                  continue;
                }

                // Unordered list
                if (/^[-*•]\s+/.test(trimmed)) {
                  const items: string[] = [];
                  while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
                    items.push(lines[i].trim().replace(/^[-*•]\s+/, ""));
                    i++;
                  }
                  renderedBlocks.push(renderListItems(items, `ul-${chunkIdx}-${partIdx}-${i}`, false, imageSubject));
                  continue;
                }

                // Ordered list
                if (/^\d+\.\s+/.test(trimmed)) {
                  const items: string[] = [];
                  while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
                    items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
                    i++;
                  }
                  renderedBlocks.push(renderListItems(items, `ol-${chunkIdx}-${partIdx}-${i}`, true, imageSubject));
                  continue;
                }

                // Regular paragraph
                renderedBlocks.push(
                  <p key={`p-${chunkIdx}-${partIdx}-${i}`}>
                    {renderInline(line, `p-${chunkIdx}-${partIdx}-${i}`, undefined, imageSubject)}
                    {isStreaming && chunkIdx === rawChunks.length - 1 && partIdx === parts.length - 1 && i === lines.length - 1 && (
                      <span className="streaming-caret bg-indigo-500 dark:bg-indigo-400" aria-hidden="true" />
                    )}
                  </p>
                );
                i++;
              }

              return <React.Fragment key={`part-${chunkIdx}-${partIdx}`}>{renderedBlocks}</React.Fragment>;
            })}
          </React.Fragment>
        );
      })}
      {!isStreaming && <LinkArtifacts content={content} />}
    </div>
  );
}
