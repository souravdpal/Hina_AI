export interface ImageRelevanceMetadata {
  title: string;
  url: string;
  imageUrl?: string;
  source?: string;
  content?: string;
}

const STOPWORDS = new Set([
  "a", "about", "and", "any", "are", "at", "best", "can", "current", "do", "for", "from", "get", "give", "her", "him", "images", "image", "in", "latest", "look", "looks", "looked", "me", "more", "new", "of", "on", "or", "photo", "photos", "picture", "pictures", "pic", "pics", "please", "portrait", "quality", "resolution", "search", "show", "some", "stunning", "the", "their", "them", "these", "this", "those", "today", "up", "wallpaper", "want", "what", "with", "you", "your", "high", "hd", "4k", "red", "blue", "black", "white", "carpet", "dress", "studio", "candid", "vintage", "beautiful", "cute", "hot", "hottie", "handsome", "pretty", "adorable", "actress", "actor", "singer", "celebrity", "celeb", "photoshoot", "shoot", "gallery", "rare", "recent", "official", "vevo", "full", "body", "closeup", "smiling", "wearing", "fashion", "style", "outfit", "concert", "performance", "event", "premiere", "movie", "film", "screenshot", "scene", "still", "says", "said", "like", "adore", "adored", "showing", "find", "searching", "there", "another", "nice", "beautifully", "i", "need", "could", "would", "tell", "who", "which", "ones", "one", "person", "people", "celebs", "celebrities", "user", "asked", "request", "wants", "favorite", "favourite", "fav", "music", "song", "songs", "album", "albums", "artist", "artists", "my", "she", "he", "it", "love", "loves", "loved", "fave", "has", "have", "had", "been", "being", "was", "were", "does", "did", "doing", "happened", "happening", "going", "news", "update", "updates", "conflict", "situation", "issue", "story", "stories", "good", "great", "amazing", "gorgeous", "lovely", "most", "all", "various", "lately", "whats", "wanna", "see", "seeing", "looking", "lookin", "yes", "so", "much", "yeah", "yep", "sure", "okay", "ok", "right", "guess", "maybe", "absolutely", "definitely", "indeed", "exactly", "totally", "really", "very", "just", "lol", "haha", "hmm", "well", "too", "thanks", "thank", "surely", "fine", "alright", "try", "again", "retry", "redo", "reload", "refresh", "same", "different", "dumb", "stupid", "idiot", "idiots", "wtf", "bruh", "lmao",
  "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth", "twentieth", "last", "final", "similar", "same", "number", "result", "results", "set", "collection", "batch", "vibe"
]);

function isNumericOrOrdinal(token: string): boolean {
  return /^\d+(?:st|nd|rd|th)?$/i.test(token);
}

export function imageSearchAnchor(query: string): string {
  return (query.toLowerCase().match(/[a-z0-9]+/g) ?? []).find(
    (token) => token.length > 2 && !isNumericOrOrdinal(token) && !STOPWORDS.has(token),
  ) ?? "";
}

function imageSearchAnchors(query: string): string[] {
  return [
    ...new Set(
      (query.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(
        (token) => token.length > 2 && !isNumericOrOrdinal(token) && !STOPWORDS.has(token),
      ),
    ),
  ];
}

export function groundImageQuery(userRequest: string, proposedQuery: string): string {
  const anchor = imageSearchAnchor(userRequest);
  if (!anchor) return proposedQuery.trim().slice(0, 256);
  const proposedTokens = new Set(proposedQuery.toLowerCase().match(/[a-z0-9]+/g) ?? []);
  return proposedTokens.has(anchor) ? proposedQuery.trim().slice(0, 256) : userRequest.trim().slice(0, 256);
}

function isWithinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    edits++;
    if (edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

function tokenSetHasAnchor(tokens: Set<string>, anchor: string): boolean {
  if (tokens.has(anchor)) return true;
  if (anchor.length < 6) return false;
  for (const token of tokens) {
    if (token.length >= 5 && isWithinOneEdit(anchor, token)) return true;
  }
  return false;
}

export function imageResultMatches(query: string, result: ImageRelevanceMetadata): boolean {
  const anchors = imageSearchAnchors(query);
  if (!anchors.length) return false;
  const titleTokens = new Set(result.title.toLowerCase().match(/[a-z0-9]+/g) ?? []);
  const pageText = `${result.url} ${result.source ?? ""} ${result.content ?? ""}`.toLowerCase();
  const pageTokens = new Set(pageText.match(/[a-z0-9]+/g) ?? []);
  // Require every useful query term so a result for a different person with
  // the same first name does not pass (for example, another Emilia).
  return anchors.every((anchor) => tokenSetHasAnchor(titleTokens, anchor) || tokenSetHasAnchor(pageTokens, anchor));
}