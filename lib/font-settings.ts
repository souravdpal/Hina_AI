export type CustomFont = {
  id: string;
  label: string;
  family: string;
  source: "google" | "upload";
  url?: string; // Google Fonts CSS URL or data URL for uploaded font
};

export type FontSettings = {
  family: string;
  size: number; // px (13..22)
  lineHeight: number; // 1.35..1.9
  customFonts: CustomFont[];
};

export const FONT_PRESETS: Array<{ label: string; family: string; google?: string; kind: string }> = [
  { label: "System Default", family: "var(--font-geist-sans), system-ui, sans-serif", kind: "Sans" },
  { label: "Inter", family: "'Inter', sans-serif", google: "Inter:wght@300;400;500;600;700", kind: "Sans" },
  { label: "Plus Jakarta Sans", family: "'Plus Jakarta Sans', sans-serif", google: "Plus+Jakarta+Sans:wght@400;500;600;700", kind: "Sans" },
  { label: "DM Sans", family: "'DM Sans', sans-serif", google: "DM+Sans:wght@400;500;600;700", kind: "Sans" },
  { label: "Outfit", family: "'Outfit', sans-serif", google: "Outfit:wght@300;400;500;600;700", kind: "Sans" },
  { label: "Literata", family: "'Literata', serif", google: "Literata:ital,wght@0,400;0,500;0,600;1,400", kind: "Serif" },
  { label: "Lora", family: "'Lora', serif", google: "Lora:ital,wght@0,400;0,500;0,600;1,400", kind: "Serif" },
  { label: "Merriweather", family: "'Merriweather', serif", google: "Merriweather:ital,wght@0,300;0,400;0,700;1,400", kind: "Serif" },
  { label: "JetBrains Mono", family: "'JetBrains Mono', monospace", google: "JetBrains+Mono:wght@400;500;600", kind: "Mono" },
];

export const DEFAULT_FONT_SETTINGS: FontSettings = {
  family: FONT_PRESETS[0].family,
  size: 15,
  lineHeight: 1.6,
  customFonts: [],
};

const STORAGE_KEY = "hina_font_settings_v1";

export function loadFontSettings(): FontSettings {
  if (typeof window === "undefined") return DEFAULT_FONT_SETTINGS;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_FONT_SETTINGS;
    const p = JSON.parse(raw) as Partial<FontSettings>;
    return {
      family: typeof p.family === "string" && p.family ? p.family : DEFAULT_FONT_SETTINGS.family,
      size: typeof p.size === "number" ? Math.min(22, Math.max(13, p.size)) : DEFAULT_FONT_SETTINGS.size,
      lineHeight: typeof p.lineHeight === "number" ? Math.min(1.9, Math.max(1.35, p.lineHeight)) : DEFAULT_FONT_SETTINGS.lineHeight,
      customFonts: Array.isArray(p.customFonts) ? p.customFonts : [],
    };
  } catch {
    return DEFAULT_FONT_SETTINGS;
  }
}

export function saveFontSettings(s: FontSettings) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // localStorage quota exceeded (e.g., very large font file)
  }
}

function ensureLink(id: string, href: string) {
  if (typeof document === "undefined") return;
  let el = document.getElementById(id) as HTMLLinkElement | null;
  if (!el) {
    el = document.createElement("link");
    el.id = id;
    el.rel = "stylesheet";
    document.head.appendChild(el);
  }
  if (el.href !== href) el.href = href;
}

function ensureFontFace(font: CustomFont) {
  if (typeof document === "undefined" || font.source !== "upload" || !font.url) return;
  const id = `hina-fontface-${font.id}`;
  if (document.getElementById(id)) return;
  const style = document.createElement("style");
  style.id = id;
  style.textContent = `@font-face { font-family: ${font.family}; src: url("${font.url}"); font-display: swap; }`;
  document.head.appendChild(style);
}

export function applyFontSettings(s: FontSettings) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.style.setProperty("--hina-font-family", s.family);
  root.style.setProperty("--hina-font-size", `${s.size}px`);
  root.style.setProperty("--hina-line-height", String(s.lineHeight));

  const preset = FONT_PRESETS.find((p) => p.family === s.family);
  if (preset?.google) {
    ensureLink(
      `hina-gfont-${preset.label.toLowerCase().replace(/\s+/g, "-")}`,
      `https://fonts.googleapis.com/css2?family=${preset.google}&display=swap`
    );
  }

  for (const cf of s.customFonts) {
    if (cf.source === "google" && cf.url) {
      ensureLink(`hina-gfont-${cf.id}`, cf.url);
    } else if (cf.source === "upload") {
      ensureFontFace(cf);
    }
  }
}

export function makeGoogleFont(name: string): CustomFont {
  const clean = name.trim();
  const slug = clean.replace(/\s+/g, "+");
  return {
    id: `g-${clean.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    label: clean,
    family: `'${clean.replace(/'/g, "")}', sans-serif`,
    source: "google",
    url: `https://fonts.googleapis.com/css2?family=${slug}:wght@400;500;600;700&display=swap`,
  };
}
