import type { ImageCategory, ImageQuerySpec } from "./types";

const CATEGORY_EXPANSIONS: Record<ImageCategory, string[]> = {
  portrait: ["portrait photography", "editorial portrait"],
  candid: ["candid photo", "street style candid"],
  photoshoot: ["photoshoot", "editorial photography"],
  professional: ["professional portrait", "studio headshot"],
  event: ["red carpet", "public appearance event"],
  editorial: ["editorial photography", "magazine shoot"],
  lifestyle: ["casual outfit street style", "everyday clothing candid"],
  nature: ["nature photography", "landscape high resolution"],
  architecture: ["architecture photography", "architectural view"],
  product: ["product photography", "studio shot"],
  artwork: ["artwork", "fine art illustration"],
  general: ["photography", "high resolution photo"],
};

const DEFAULT_EXCLUSION_NEGATIVES = ["meme", "gif", "fanart", "collage", "wallpaper"];

const TITLE_NOISE_WORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "are", "was", "were", "has", "have", "had",
  "photo", "photos", "picture", "pictures", "pic", "pics", "image", "images", "img", "wallpaper",
  "gallery", "result", "results", "free", "download", "stock", "best", "top", "new", "full",
  "high", "resolution", "size", "jpg", "jpeg", "png", "webp", "gif", "com", "org", "net", "www",
  "http", "https", "html", "php", "pin", "pinterest",
]);

function distinctPhrases(values: string[]) {
  const unique = [...new Set(values.map((value) => value.trim()).filter(Boolean))];
  return unique.filter((value) => {
    const words = value.toLowerCase().split(/\s+/).filter(Boolean);
    return !unique.some((other) => {
      if (other === value) return false;
      const otherWords = new Set(other.toLowerCase().split(/\s+/).filter(Boolean));
      return words.length < otherWords.size && words.every((word) => otherWords.has(word));
    });
  });
}

function extractSelectedTitleTokens(selectedTitle: string, subject: string): string[] {
  const subjectTokens = new Set(
    subject
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, " ")
      .split(/\s+/)
      .filter(Boolean),
  );
  const seen = new Set<string>();
  const tokens: string[] = [];

  for (const raw of selectedTitle.replace(/[^\p{L}\p{N}\s-]/gu, " ").split(/\s+/)) {
    const word = raw.trim();
    const lower = word.toLowerCase();
    if (
      word.length <= 2 ||
      /^\d+(?:st|nd|rd|th)?$/i.test(lower) ||
      TITLE_NOISE_WORDS.has(lower) ||
      subjectTokens.has(lower) ||
      seen.has(lower)
    ) {
      continue;
    }
    seen.add(lower);
    tokens.push(word);
    if (tokens.length >= 4) break;
  }

  return tokens;
}

export function buildNegativeTerms(spec: Pick<ImageQuerySpec, "category" | "exclusions" | "style">): string[] {
  const negatives = new Set<string>();
  const styleText = [spec.category, ...spec.style].join(" ").toLowerCase();

  for (const term of DEFAULT_EXCLUSION_NEGATIVES) {
    if (!styleText.includes(term)) negatives.add(term);
  }
  for (const exclusion of spec.exclusions) {
    const cleaned = exclusion.trim().toLowerCase();
    if (!cleaned) continue;
    if (cleaned === "fan edits" || cleaned === "fan edit") {
      negatives.add("fanart");
      negatives.add("edit");
    } else if (cleaned === "advertisements" || cleaned === "ads") {
      negatives.add("advertisement");
      negatives.add("banner");
    } else if (cleaned === "memes") {
      negatives.add("meme");
    } else if (cleaned !== "unrelated people") {
      negatives.add(cleaned);
    }
  }
  return [...negatives].slice(0, 8);
}

export function expandImageQueries(spec: Omit<ImageQuerySpec, "queries"> & { selectedTitle?: string }): string[] {
  const subject = spec.subject.trim().replace(/\s+/g, " ");
  if (!subject) return [];

  const categoryPhrases = CATEGORY_EXPANSIONS[spec.category] ?? CATEGORY_EXPANSIONS.general;
  const styles = distinctPhrases(spec.style.filter((item) => !subject.toLowerCase().includes(item.toLowerCase())));
  const attrs = distinctPhrases(spec.visualAttributes.filter((item) => !subject.toLowerCase().includes(item.toLowerCase())));
  const qualifierSlice = distinctPhrases([...styles.slice(0, 3), ...attrs.slice(0, 2)]).join(" ").trim();

  const candidates: string[] = [];

  // Prioritize the selected image's cleaned title tokens first on "more like #N" refinements
  if (spec.selectedTitle) {
    const selectedTokens = extractSelectedTitleTokens(spec.selectedTitle, subject);
    if (selectedTokens.length) {
      candidates.push([subject, ...selectedTokens, ...attrs.slice(0, 1)].filter(Boolean).join(" ").trim());
    }
  }

  // Primary targeted query combining subject + category/style/attributes
  const primaryParts = [
    subject,
    spec.category !== "general" && !qualifierSlice.toLowerCase().includes(spec.category) ? spec.category : "",
    qualifierSlice,
  ].filter(Boolean);
  candidates.push(primaryParts.join(" ").trim());

  // Secondary query with editorial/category expansion
  const primaryExpansion = categoryPhrases[0];
  if (primaryExpansion) {
    const expanded = [subject, primaryExpansion, ...attrs.slice(0, 2)].filter(Boolean).join(" ").trim();
    candidates.push(expanded);
  }

  // Tertiary fallback angle when not already anchored to a selected image
  if (!spec.selectedTitle && categoryPhrases[1]) {
    candidates.push([subject, categoryPhrases[1], ...styles.slice(0, 1)].filter(Boolean).join(" ").trim());
  }

  // Orientation hint query when tall/wide requested explicitly
  if (spec.orientation === "tall") {
    candidates.push(`${subject} vertical portrait`);
  } else if (spec.orientation === "wide") {
    candidates.push(`${subject} landscape wide shot`);
  }

  // Clean, deduplicate, and cap query length at 160 chars for search APIs
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const raw of candidates) {
    const cleaned = raw.replace(/\s+/g, " ").trim().slice(0, 160);
    const key = cleaned.toLowerCase();
    if (!cleaned || seen.has(key)) continue;
    seen.add(key);
    unique.push(cleaned);
    if (unique.length >= 4) break;
  }
  return unique;
}
