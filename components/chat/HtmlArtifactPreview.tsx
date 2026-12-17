"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, Code2, Copy, Download, Eye, Maximize, Minimize, Monitor, Smartphone } from "lucide-react";
import type { SkillGuiArtifact } from "./types";

function injectBridgeAndPolicy(documentHtml: string, bridgeId: string): string {
  const policy =
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: https:; font-src data:; media-src data: https:; connect-src \'none\'; object-src \'none\'; frame-src \'none\'; base-uri \'none\'; form-action \'none\'"><meta name="referrer" content="no-referrer">';

  const baseStyles = `<style>
  html, body { margin: 0; padding: 0; box-sizing: border-box; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  *, *::before, *::after { box-sizing: inherit; }
  ::-webkit-scrollbar { width: 6px; height: 6px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: rgba(113,113,122,0.35); border-radius: 9999px; }
</style>`;

  const heightScript = `<script>
(function(){
  var id = ${JSON.stringify(bridgeId)};
  function report(){
    try {
      var h = Math.max(
        document.documentElement ? document.documentElement.scrollHeight : 0,
        document.body ? document.body.scrollHeight : 0
      );
      if (h > 0) window.parent.postMessage({ type: "hina-html-height", id: id, height: h }, "*");
    } catch (_) {}
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", report);
  else report();
  window.addEventListener("load", report);
  if (typeof ResizeObserver !== "undefined") {
    try { new ResizeObserver(report).observe(document.documentElement); } catch (_) {}
  }
  setTimeout(report, 120);
  setTimeout(report, 450);
})();
</script>`;

  const headInject = `${policy}\n${baseStyles}`;
  let out = documentHtml;

  if (/<head(?:\s[^>]*)?>/i.test(out)) {
    out = out.replace(/<head(?:\s[^>]*)?>/i, (head) => `${head}\n${headInject}`);
  } else if (/<html(?:\s[^>]*)?>/i.test(out)) {
    out = out.replace(/<html(?:\s[^>]*)?>/i, (html) => `${html}\n<head>\n${headInject}\n</head>`);
  } else {
    out = `<!doctype html><html><head><meta charset="utf-8">\n${headInject}\n</head><body style="padding:14px;background:#09090b;color:#f4f4f5;">${out}</body></html>`;
  }

  if (/<\/body>/i.test(out)) {
    out = out.replace(/<\/body>/i, `${heightScript}\n</body>`);
  } else {
    out = `${out}\n${heightScript}`;
  }
  return out;
}

export function HtmlArtifactPreview({ artifact }: { artifact: SkillGuiArtifact }) {
  const rawContent = artifact.content ?? "";
  const defaultHeight = Math.max(200, Math.min(760, artifact.height ?? 440));
  const bridgeId = useId();

  const containerRef = useRef<HTMLElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const [tab, setTab] = useState<"preview" | "code">("preview");
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [measuredHeight, setMeasuredHeight] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);

  const srcDoc = useMemo(() => injectBridgeAndPolicy(rawContent, bridgeId), [rawContent, bridgeId]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data as { type?: string; id?: string; height?: number } | null;
      if (!data || data.type !== "hina-html-height" || data.id !== bridgeId) return;
      if (typeof data.height === "number" && Number.isFinite(data.height) && data.height > 40) {
        const clamped = Math.max(200, Math.min(760, Math.ceil(data.height) + 8));
        setMeasuredHeight(clamped);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [bridgeId]);

  useEffect(() => {
    const onFullscreen = () => setIsFullscreen(document.fullscreenElement === containerRef.current);
    document.addEventListener("fullscreenchange", onFullscreen);
    return () => document.removeEventListener("fullscreenchange", onFullscreen);
  }, []);

  const toggleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement === el) {
      void document.exitFullscreen();
    } else {
      void el.requestFullscreen().catch(() => {});
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard may be unavailable
    }
  };

  const handleDownload = () => {
    const slug = (artifact.label || "hina-visual")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "hina-visual";
    const blob = new Blob([rawContent], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${slug}.html`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const frameHeight = measuredHeight ?? defaultHeight;

  return (
    <section
      ref={containerRef}
      aria-label={artifact.label || "Interactive HTML preview"}
      className={`my-2 flex flex-col overflow-hidden border border-zinc-200/90 bg-white shadow-md dark:border-zinc-800 dark:bg-zinc-950 ${
        isFullscreen ? "fixed inset-0 z-[9999] h-[100dvh] w-[100vw] rounded-none border-0" : "rounded-2xl"
      }`}
    >
      <header className="flex flex-wrap items-center gap-2 border-b border-zinc-200/80 bg-zinc-50/90 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-900/90">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="h-2 w-2 shrink-0 rounded-full bg-violet-500 shadow-[0_0_8px_rgba(139,92,246,0.6)]" />
          <span className="truncate font-semibold text-zinc-800 dark:text-zinc-100">
            {artifact.label || "Interactive visual"}
          </span>
          <span className="hidden sm:inline-flex rounded-md bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-600 dark:text-violet-300">
            Sandboxed
          </span>
        </div>

        <div className="flex items-center gap-1">
          <div className="flex items-center rounded-lg border border-zinc-200 bg-zinc-100 p-0.5 dark:border-zinc-800 dark:bg-zinc-950">
            <button
              type="button"
              onClick={() => setTab("preview")}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                tab === "preview"
                  ? "bg-white text-zinc-900 shadow-2xs dark:bg-zinc-800 dark:text-white"
                  : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
              }`}
            >
              <Eye className="h-3 w-3" />
              <span>Preview</span>
            </button>
            <button
              type="button"
              onClick={() => setTab("code")}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                tab === "code"
                  ? "bg-white text-zinc-900 shadow-2xs dark:bg-zinc-800 dark:text-white"
                  : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
              }`}
            >
              <Code2 className="h-3 w-3" />
              <span>Code</span>
            </button>
          </div>

          {tab === "preview" && (
            <div className="hidden sm:flex items-center rounded-lg border border-zinc-200 bg-white p-0.5 dark:border-zinc-800 dark:bg-zinc-950">
              <button
                type="button"
                onClick={() => setViewport("desktop")}
                aria-label="Full width"
                title="Full width"
                className={`rounded-md p-1 transition ${
                  viewport === "desktop"
                    ? "bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-white"
                    : "text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                }`}
              >
                <Monitor className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewport("mobile")}
                aria-label="Mobile width"
                title="Mobile width (390px)"
                className={`rounded-md p-1 transition ${
                  viewport === "mobile"
                    ? "bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-white"
                    : "text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                }`}
              >
                <Smartphone className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handleCopy}
            aria-label="Copy HTML source"
            title="Copy HTML"
            className="grid h-7 w-7 place-items-center rounded-lg border border-zinc-200 bg-white text-zinc-600 transition hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={handleDownload}
            aria-label="Download HTML file"
            title="Download .html"
            className="grid h-7 w-7 place-items-center rounded-lg border border-zinc-200 bg-white text-zinc-600 transition hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <Download className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
            title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
            className="grid h-7 w-7 place-items-center rounded-lg border border-zinc-200 bg-white text-zinc-600 transition hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            {isFullscreen ? <Minimize className="h-3.5 w-3.5" /> : <Maximize className="h-3.5 w-3.5" />}
          </button>
        </div>
      </header>

      {tab === "code" ? (
        <pre
          className={`overflow-auto bg-zinc-950 p-4 font-mono text-xs leading-relaxed text-zinc-100 chat-scroll ${
            isFullscreen ? "flex-1 min-h-0" : ""
          }`}
          style={isFullscreen ? undefined : { maxHeight: Math.max(frameHeight, 380) }}
        >
          <code>{rawContent}</code>
        </pre>
      ) : (
        <div
          className={`flex justify-center overflow-hidden bg-zinc-100/70 dark:bg-zinc-950 ${
            isFullscreen ? "flex-1 min-h-0" : ""
          }`}
        >
          <div
            className={`transition-all duration-200 ${
              viewport === "mobile"
                ? "my-3 w-[390px] max-w-full overflow-hidden rounded-[1.5rem] border-4 border-zinc-800 bg-zinc-950 shadow-xl"
                : "w-full"
            }`}
          >
            <iframe
              ref={iframeRef}
              title={artifact.label || "HTML preview"}
              srcDoc={srcDoc}
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              loading="lazy"
              className="block w-full border-0 bg-zinc-950"
              style={{ height: isFullscreen ? "100%" : frameHeight }}
            />
          </div>
        </div>
      )}
    </section>
  );
}
