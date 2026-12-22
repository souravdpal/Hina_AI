export type GalleryLayout = "auto" | "hero" | "row" | "grid" | "carousel" | "masonry";
export type GalleryRatio = "auto" | "16:9" | "16:10" | "4:3" | "1:1" | "3:4" | "4:5" | "9:16";
export type GallerySize = "compact" | "medium" | "large";
export type GalleryCaptions = "below" | "overlay" | "none";

export interface GalleryPresentation {
  layout?: GalleryLayout;
  columns?: 1 | 2 | 3 | 4;
  ratio?: GalleryRatio;
  size?: GallerySize;
  captions?: GalleryCaptions;
  limit?: number;
  title?: string;
}

const VALID_LAYOUTS = new Set<GalleryLayout>(["auto", "hero", "row", "grid", "carousel", "masonry"]);
const VALID_RATIOS = new Set<GalleryRatio>(["auto", "16:9", "16:10", "4:3", "1:1", "3:4", "4:5", "9:16"]);
const VALID_SIZES = new Set<GallerySize>(["compact", "medium", "large"]);
const VALID_CAPTIONS = new Set<GalleryCaptions>(["below", "overlay", "none"]);

const DIRECTIVE_RE = /<(?:hina-gallery|image[- ]gallery|gallery)\b([^>]*)\/?>/gi;
const ATTR_RE = /([a-zA-Z_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;

export function parseGalleryDirective(content: string): {
  cleanContent: string;
  presentation: GalleryPresentation | null;
} {
  let presentation: GalleryPresentation | null = null;

  const cleanContent = content.replace(DIRECTIVE_RE, (_full, attrString: string) => {
    const parsed: GalleryPresentation = {};
    let match: RegExpExecArray | null;
    ATTR_RE.lastIndex = 0;

    while ((match = ATTR_RE.exec(attrString)) !== null) {
      const key = match[1].toLowerCase();
      const val = (match[2] ?? match[3] ?? match[4] ?? "").trim();
      if (!val) continue;

      if (key === "layout" && VALID_LAYOUTS.has(val as GalleryLayout)) {
        parsed.layout = val as GalleryLayout;
      } else if ((key === "ratio" || key === "aspectratio" || key === "aspect") && VALID_RATIOS.has(val as GalleryRatio)) {
        parsed.ratio = val as GalleryRatio;
      } else if (key === "size" && VALID_SIZES.has(val as GallerySize)) {
        parsed.size = val as GallerySize;
      } else if (key === "captions" && VALID_CAPTIONS.has(val as GalleryCaptions)) {
        parsed.captions = val as GalleryCaptions;
      } else if (key === "columns" || key === "cols") {
        const n = Number(val);
        if (n >= 1 && n <= 4) parsed.columns = Math.round(n) as 1 | 2 | 3 | 4;
      } else if (key === "limit") {
        const n = Number(val);
        if (Number.isFinite(n) && n >= 1 && n <= 24) parsed.limit = Math.round(n);
      } else if (key === "title") {
        parsed.title = val.slice(0, 80);
      }
    }

    if (Object.keys(parsed).length > 0) {
      presentation = parsed;
    }
    return "";
  });

  return {
    cleanContent: cleanContent.replace(/\n{3,}/g, "\n\n").trim(),
    presentation,
  };
}

export function ratioToCssClass(ratio: GalleryRatio, fallback: "landscape" | "portrait" | "square" = "landscape"): string {
  switch (ratio) {
    case "16:9":
      return "aspect-video";
    case "16:10":
      return "aspect-[16/10]";
    case "4:3":
      return "aspect-[4/3]";
    case "1:1":
      return "aspect-square";
    case "3:4":
      return "aspect-[3/4]";
    case "4:5":
      return "aspect-[4/5]";
    case "9:16":
      return "aspect-[9/16]";
    case "auto":
    default:
      if (fallback === "portrait") return "aspect-[4/5]";
      if (fallback === "square") return "aspect-square";
      return "aspect-[16/10]";
  }
}

export function detectOrientation(
  items: Array<{ width?: number; height?: number }>,
): { dominant: "landscape" | "portrait" | "square"; mixed: boolean } {
  let landscape = 0;
  let portrait = 0;
  let square = 0;

  for (const item of items) {
    if (!item.width || !item.height) continue;
    const r = item.width / item.height;
    if (r >= 1.2) landscape++;
    else if (r <= 0.85) portrait++;
    else square++;
  }

  const total = landscape + portrait + square;
  if (!total) return { dominant: "landscape", mixed: false };

  const mixed = landscape > 0 && portrait > 0;
  if (portrait > landscape && portrait >= square) return { dominant: "portrait", mixed };
  if (square > landscape && square > portrait) return { dominant: "square", mixed };
  return { dominant: "landscape", mixed };
}

export interface GalleryAutoContext {
  query?: string;
  userPrompt?: string;
  hasProse?: boolean;
}

export function resolveGalleryPresentation(
  explicit: GalleryPresentation | null | undefined,
  items: Array<{ width?: number; height?: number }>,
  context?: GalleryAutoContext,
): Required<Omit<GalleryPresentation, "title" | "limit">> & { title?: string; limit?: number } {
  const { dominant, mixed } = detectOrientation(items);
  const count = items.length;
  const ctxText = `${context?.userPrompt ?? ""} ${context?.query ?? ""}`.toLowerCase();

  const wantsMultiple = /\b(?:more|many|multiple|all|set|gallery|collection|options|examples|\d{1,2}\s+(?:pics|photos|images|wallpapers))\b/i.test(ctxText);
  const wantsPhone = /\b(?:phone|mobile|lock\s*screen|vertical|9:16|tall)\b/i.test(ctxText);
  const wantsWallpaper = /\b(?:wall?a?p+a?p+e?r|wal+paper|desktop|background|banner|landscape|wide|scenery|4k|ultrawide)\b/i.test(ctxText);
  const wantsPortrait = /\b(?:portrait|outfit|dress|fashion|look|red carpet|headshot|selfie)\b/i.test(ctxText);
  const wantsSquare = /\b(?:square|avatar|icon|logo|profile\s*pic|pfp|dp|album|cover)\b/i.test(ctxText);

  const explicitLayout = explicit?.layout && explicit.layout !== "auto" ? explicit.layout : "auto";
  let layout: GalleryLayout = (context?.hasProse && !wantsMultiple && (explicitLayout === "row" || explicitLayout === "grid")) ? "hero" : explicitLayout;
  if (layout === "auto") {
    if (count === 1 || ((wantsWallpaper || wantsPhone) && !wantsMultiple)) {
      layout = "hero";
    } else if (context?.hasProse && !wantsMultiple) {
      layout = "hero";
    } else if (count === 2) {
      layout = "row";
    } else if (mixed && count >= 5) {
      layout = "masonry";
    } else if (count >= 7) {
      layout = "carousel";
    } else {
      layout = "grid";
    }
  }

  const columns: 1 | 2 | 3 | 4 =
    explicit?.columns ??
    (layout === "hero" ? 1 : layout === "row" || count === 2 || count === 4 ? 2 : 3);

  const ratio: GalleryRatio =
    explicit?.ratio && explicit.ratio !== "auto"
      ? explicit.ratio
      : wantsPhone
        ? "9:16"
        : wantsSquare
          ? "1:1"
          : wantsWallpaper || (layout === "hero" && dominant === "landscape")
            ? "16:9"
            : wantsPortrait || dominant === "portrait"
              ? "4:5"
              : dominant === "square"
                ? "1:1"
                : "16:10";

  const size: GallerySize =
    explicit?.size ??
    (wantsPhone || wantsSquare || (context?.hasProse && !wantsMultiple)
      ? "compact"
      : layout === "hero"
        ? "large"
        : "medium");

  const captions: GalleryCaptions =
    explicit?.captions ??
    (wantsWallpaper || wantsPortrait || wantsPhone ? "overlay" : wantsSquare ? "none" : "below");

  const limit =
    explicit?.limit ??
    ((wantsWallpaper || wantsPhone || (context?.hasProse && !wantsMultiple)) && layout === "hero"
      ? 1
      : undefined);

  return {
    layout,
    columns,
    ratio,
    size,
    captions,
    limit,
    title: explicit?.title,
  };
}

export interface GalleryAutoContext {
  query?: string;
  userPrompt?: string;
  hasProse?: boolean;
}

export function inferGalleryPresentation(
  explicit: GalleryPresentation | null | undefined,
  items: Array<{ width?: number; height?: number }>,
  context?: GalleryAutoContext,
): GalleryPresentation {
  const ctxEarly = `${context?.userPrompt ?? ""} ${context?.query ?? ""}`.toLowerCase();
  const userWantsMultiple = /\b(?:grid|more|many|multiple|all|set|gallery|collection|options|examples|\d{1,2}\s+(?:pics|photos|images|wallpapers))\b/i.test(ctxEarly);
  const isWallpaperReq = /\b(?:wall?a?p+a?p+e?r|wal+paper|desktop|background|banner|4k|ultrawide)\b/i.test(ctxEarly);
  if (explicit && Object.keys(explicit).length > 0) {
    // Keep gorgeous hero + horizontal scroll strip for wallpapers unless user explicitly asked for a grid/multiple
    if (isWallpaperReq && !userWantsMultiple && explicit.layout !== "carousel" && explicit.layout !== "masonry") {
      return { ...explicit, layout: "hero", ratio: explicit.ratio && explicit.ratio !== "auto" ? explicit.ratio : "16:9", size: "large", captions: "overlay" };
    }
    return explicit;
  }

  const { dominant } = detectOrientation(items);
  const ctxText = `${context?.userPrompt ?? ""} ${context?.query ?? ""}`.toLowerCase();

  const wantsMultiple = /\b(?:more|many|multiple|all|set|gallery|collection|options|examples|\d{1,2}\s+(?:pics|photos|images|wallpapers))\b/i.test(ctxText);
  const wantsPhone = /\b(?:phone|mobile|lock\s*screen|vertical|9:16|tall)\b/i.test(ctxText);
  const wantsWallpaper = /\b(?:wall?a?p+a?p+e?r|wal+paper|desktop|background|banner|landscape|wide|scenery|4k|ultrawide)\b/i.test(ctxText);
  const wantsPortrait = /\b(?:portrait|outfit|dress|fashion|look|red carpet|headshot|selfie)\b/i.test(ctxText);
  const wantsSquare = /\b(?:square|avatar|icon|logo|profile\s*pic|pfp|dp|album|cover)\b/i.test(ctxText);

  if (wantsPhone && !wantsMultiple) {
    return { layout: "hero", ratio: "9:16", size: "compact", captions: "overlay" };
  }
  if (wantsWallpaper && !wantsMultiple) {
    return { layout: "hero", ratio: "16:9", size: "large", captions: "overlay" };
  }
  if (wantsSquare && !wantsMultiple) {
    return { layout: "hero", ratio: "1:1", size: "compact", captions: "none" };
  }
  if (wantsPortrait && !wantsMultiple) {
    return { layout: "grid", ratio: "4:5", size: "medium", captions: "overlay", limit: 2 };
  }
  if (context?.hasProse && !wantsMultiple) {
    const ratio: GalleryRatio =
      dominant === "portrait" ? "4:5" : dominant === "square" ? "1:1" : "16:9";
    return { layout: "hero", ratio, size: "compact", captions: "overlay" };
  }
  return { layout: "auto", ratio: "auto", size: "medium", captions: "below" };
}
