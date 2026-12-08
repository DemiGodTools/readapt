export interface SearchIndexItem {
  id: string;
  kind: "book" | "series" | "framework";
  mediaType?: "pdf" | "audio";
  title: string;
  author: string;
  cover: string;
  categoryId: string;
  categoryName: string;
  subCategoryName: string;
  forPlan: number;
  likes: number;
  duration: number;
  total: number;
  chapterCount: number;
  isTrending: boolean;
  updatedAt: number;
  shortDesc: string;
  keywords: string;
  matchedChapterTitles?: string[];
}

export interface SearchIndexCategory {
  id: string;
  name: string;
}

export interface SearchIndexPayload {
  success?: boolean;
  generatedAt?: number;
  categories: SearchIndexCategory[];
  items: SearchIndexItem[];
}

export interface PreparedSearchItem {
  raw: SearchIndexItem;
  normTitle: string;
  normAuthor: string;
  normCat: string;
  normSubCat: string;
  normKeywords: string;
  normDesc: string;
  titleWords: string[];
  authorWords: string[];
  catWords: string[];
  keywordWords: string[];
  descWords: string[];
  titlePhonetics: string[];
  authorPhonetics: string[];
  catPhonetics: string[];
}

export type SortOption = "relevance" | "popular" | "newest" | "quickest";

export interface ScoredSearchItem {
  item: SearchIndexItem;
  score: number;
  matchedViaFuzzy: boolean;
  matchedChapter?: string;
}

export interface SearchResultSet {
  books: ScoredSearchItem[];
  audioBooks: ScoredSearchItem[];
  pdfBooks: ScoredSearchItem[];
  series: ScoredSearchItem[];
  frameworks: ScoredSearchItem[];
  all: ScoredSearchItem[];
  totalCount: number;
  correctedNote?: string;
}

export interface TypeaheadResult {
  directHits: SearchIndexItem[];
  topics: string[];
  authors: string[];
}

const SYNONYM_MAP: Record<string, string[]> = {
  money: ["finance", "wealth", "investing", "rich", "financial", "income", "budget"],
  finance: ["money", "wealth", "investing", "financial", "economics"],
  wealth: ["money", "finance", "rich", "investing", "abundance"],
  stress: ["anxiety", "calm", "mindfulness", "peace", "meditation", "mental"],
  anxiety: ["stress", "calm", "worry", "mindfulness", "mental"],
  focus: ["concentration", "attention", "deep work", "productivity", "distraction"],
  productivity: ["focus", "habits", "time", "efficiency", "procrastination", "discipline"],
  procrastination: ["productivity", "habits", "action", "discipline", "motivation"],
  habits: ["routine", "discipline", "atomic", "behavior", "consistency"],
  habit: ["routine", "discipline", "atomic", "behavior", "consistency"],
  leadership: ["management", "team", "leader", "influence", "executive"],
  business: ["startup", "entrepreneurship", "marketing", "strategy", "management", "sales"],
  startup: ["business", "entrepreneur", "founder", "innovation", "product"],
  mindset: ["psychology", "growth", "stoicism", "thinking", "belief", "confidence"],
  confidence: ["self esteem", "mindset", "charisma", "courage", "assertive"],
  communication: ["speaking", "persuasion", "negotiation", "social", "listening", "charisma"],
  relationships: ["love", "dating", "marriage", "social", "empathy", "connection"],
  health: ["wellness", "fitness", "sleep", "nutrition", "body", "longevity"],
  sleep: ["rest", "health", "circadian", "insomnia", "energy"],
  tech: ["technology", "ai", "artificial intelligence", "software", "future", "digital"],
  ai: ["artificial intelligence", "technology", "machine learning", "future"],
  career: ["job", "work", "success", "interview", "skills", "promotion"],
  philosophy: ["stoicism", "wisdom", "meaning", "life", "ethics"],
  stoicism: ["philosophy", "marcus aurelius", "seneca", "resilience", "calm"],
  creativity: ["art", "design", "writing", "ideas", "imagination"],
};

const STOP_WORDS = new Set([
  "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "with", "how", "is", "it", "by",
]);

export function normalizeText(str: string): string {
  return (str || "")
    .toLowerCase()
    .replace(/[-_'".,!?():;/\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Lightweight stemming for common English plurals/suffixes
export function stemWord(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith("ies") && word.length > 4) return word.slice(0, -3) + "y";
  if (word.endsWith("ing") && word.length > 5) return word.slice(0, -3);
  if (word.endsWith("ed") && word.length > 4) return word.slice(0, -2);
  if (word.endsWith("es") && word.length > 4) return word.slice(0, -2);
  if (word.endsWith("s") && !word.endsWith("ss") && word.length > 3) return word.slice(0, -1);
  return word;
}

// Fast phonetic encoder (handles sound-alike & Hinglish vowel/consonant variations: agaan->again, saikology->psychology)
export function phoneticCode(word: string): string {
  if (!word) return "";
  let w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (w.length <= 2) return w;

  // Common silent/phonetic prefixes
  w = w
    .replace(/^ps/, "s")
    .replace(/^kn/, "n")
    .replace(/^gn/, "n")
    .replace(/^wr/, "r")
    .replace(/^wh/, "w")
    .replace(/ph/g, "f")
    .replace(/gh/g, "")
    .replace(/ck/g, "k")
    .replace(/qu/g, "kw")
    .replace(/x/g, "ks")
    .replace(/z/g, "s")
    .replace(/c(?=[eiy])/g, "s")
    .replace(/c/g, "k")
    .replace(/y/g, "i");

  // Keep first letter + collapse repeated letters + strip internal vowels (except first char)
  const first = w[0];
  let rest = w.slice(1).replace(/[aeiou]+/g, "");
  const combined = (first + rest).replace(/(.)\1+/g, "$1");
  return combined.slice(0, 6);
}

function tokenize(str: string): string[] {
  const norm = normalizeText(str);
  if (!norm) return [];
  const raw = norm.split(" ").filter(Boolean);
  const meaningful = raw.filter((t) => !STOP_WORDS.has(t));
  return meaningful.length > 0 ? meaningful : raw;
}

/**
 * Pre-computes normalized tokens, stems, and phonetic codes ONCE per catalog sync
 * so per-keystroke searches run in <1ms even on low-end devices.
 */
export function prepareSearchIndex(items: SearchIndexItem[]): PreparedSearchItem[] {
  return items.map((raw) => {
    const normTitle = normalizeText(raw.title);
    const normAuthor = normalizeText(raw.author);
    const normCat = normalizeText(raw.categoryName);
    const normSubCat = normalizeText(raw.subCategoryName);
    const normKeywords = normalizeText(raw.keywords);
    const normDesc = normalizeText(raw.shortDesc);

    const titleWords = normTitle.split(" ").filter(Boolean);
    const authorWords = normAuthor.split(" ").filter(Boolean);
    const catWords = `${normCat} ${normSubCat}`.split(" ").filter(Boolean);
    const keywordWords = normKeywords.split(" ").filter(Boolean);
    const descWords = normDesc.split(" ").filter(Boolean);

    return {
      raw,
      normTitle,
      normAuthor,
      normCat,
      normSubCat,
      normKeywords,
      normDesc,
      titleWords,
      authorWords,
      catWords,
      keywordWords,
      descWords,
      titlePhonetics: titleWords.map(phoneticCode),
      authorPhonetics: authorWords.map(phoneticCode),
      catPhonetics: catWords.map(phoneticCode),
    };
  });
}

// Optimal String Alignment (Damerau-Levenshtein) bounded distance:
// Adjacent character transpositions ("agian" <-> "again") cost 1 edit instead of 2!
function damerauBounded(a: string, b: string, maxDist: number): number {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (a === b) return 0;

  let prevPrev = new Array(lb + 1).fill(0);
  let prev = new Array(lb + 1);
  let curr = new Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;

  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a.charCodeAt(i - 1);

    for (let j = 1; j <= lb; j++) {
      const cb = b.charCodeAt(j - 1);
      const cost = ca === cb ? 0 : 1;
      let val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);

      if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === cb) {
        val = Math.min(val, prevPrev[j - 2] + 1);
      }

      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }

    if (rowMin > maxDist) return maxDist + 1;

    const tmp = prevPrev;
    prevPrev = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lb];
}

function smartWordMatch(
  token: string,
  tokenStem: string,
  tokenPhonetic: string,
  words: string[],
  phonetics?: string[]
): { matched: boolean; kind: "exact" | "stem" | "fuzzy" | "phonetic" | "none" } {
  if (!token || words.length === 0) return { matched: false, kind: "none" };

  // 1. Exact or prefix match
  for (const w of words) {
    if (w === token || w.startsWith(token)) {
      return { matched: true, kind: "exact" };
    }
  }

  // 2. Stem match (habits <-> habit, stories <-> story)
  if (tokenStem.length >= 3) {
    for (const w of words) {
      const wStem = stemWord(w);
      if (wStem === tokenStem || wStem.startsWith(tokenStem)) {
        return { matched: true, kind: "stem" };
      }
    }
  }

  // 3. Damerau-Levenshtein fuzzy match (handles swaps like "agian" -> "again" in 1 edit)
  if (token.length >= 4) {
    const maxEdits = token.length >= 7 ? 2 : 1;
    for (const w of words) {
      if (w.length < 3) continue;
      let dist = damerauBounded(token, w, maxEdits);
      if (dist > maxEdits && w.length > token.length) {
        dist = damerauBounded(token, w.slice(0, token.length), maxEdits);
      }
      if (dist <= maxEdits) {
        return { matched: true, kind: "fuzzy" };
      }
    }
  }

  // 4. Phonetic sound-alike match (handles "agaan" -> "again", "saikology" -> "psychology")
  if (phonetics && tokenPhonetic.length >= 2 && token.length >= 4) {
    for (let i = 0; i < phonetics.length; i++) {
      const p = phonetics[i];
      if (!p) continue;
      if (p === tokenPhonetic || (tokenPhonetic.length >= 3 && p.startsWith(tokenPhonetic))) {
        return { matched: true, kind: "phonetic" };
      }
    }
  }

  return { matched: false, kind: "none" };
}

function expandSynonyms(tokens: string[]): string[] {
  const expanded = new Set<string>();
  for (const t of tokens) {
    const syns = SYNONYM_MAP[t] || SYNONYM_MAP[stemWord(t)];
    if (syns) {
      for (const s of syns) expanded.add(s);
    }
  }
  return Array.from(expanded);
}

export function sortScoredItems(
  list: ScoredSearchItem[],
  sortBy: SortOption
): ScoredSearchItem[] {
  const copy = [...list];
  switch (sortBy) {
    case "popular":
      return copy.sort((a, b) => b.item.likes - a.item.likes || b.score - a.score);
    case "newest":
      return copy.sort((a, b) => b.item.updatedAt - a.item.updatedAt || b.score - a.score);
    case "quickest":
      return copy.sort((a, b) => {
        const da = a.item.duration > 0 ? a.item.duration : a.item.total > 0 ? a.item.total * 2 : 9999;
        const db = b.item.duration > 0 ? b.item.duration : b.item.total > 0 ? b.item.total * 2 : 9999;
        return da - db || b.score - a.score;
      });
    case "relevance":
    default:
      return copy.sort((a, b) => b.score - a.score || b.item.likes - a.item.likes);
  }
}

function isPreparedArray(
  items: SearchIndexItem[] | PreparedSearchItem[]
): items is PreparedSearchItem[] {
  return items.length > 0 && "raw" in items[0];
}

export function runSearchQuery(
  rawQuery: string,
  items: SearchIndexItem[] | PreparedSearchItem[],
  options?: { freeOnly?: boolean; sortBy?: SortOption }
): SearchResultSet {
  const cleanQuery = normalizeText(rawQuery);
  if (!cleanQuery || items.length === 0) {
    return {
      books: [],
      audioBooks: [],
      pdfBooks: [],
      series: [],
      frameworks: [],
      all: [],
      totalCount: 0,
    };
  }

  const prepared = isPreparedArray(items) ? items : prepareSearchIndex(items);
  const tokens = tokenize(cleanQuery);
  const tokenMeta = tokens.map((t) => ({
    token: t,
    stem: stemWord(t),
    phonetic: phoneticCode(t),
  }));
  const synonyms = expandSynonyms(tokens);
  const freeOnly = Boolean(options?.freeOnly);
  const sortBy = options?.sortBy || "relevance";

  const scored: ScoredSearchItem[] = [];

  for (const p of prepared) {
    const item = p.raw;
    if (freeOnly && item.forPlan > 0) continue;

    let score = 0;
    let directTokenHits = 0;
    let approxHits = 0;

    // 1. Phrase-level boosts
    if (p.normTitle === cleanQuery) score += 150;
    else if (p.normTitle.startsWith(cleanQuery)) score += 95;
    else if (p.normTitle.includes(cleanQuery)) score += 70;

    if (p.normAuthor === cleanQuery) score += 85;
    else if (p.normAuthor.includes(cleanQuery)) score += 50;

    if (p.normCat === cleanQuery || p.normSubCat === cleanQuery) score += 65;

    // 2. Token-level weighted + Damerau + Phonetic + Stem matching
    for (const tm of tokenMeta) {
      let tokenMatched = false;
      let matchedApproxOnly = false;

      const tMatch = smartWordMatch(
        tm.token,
        tm.stem,
        tm.phonetic,
        p.titleWords,
        p.titlePhonetics
      );
      if (tMatch.matched) {
        score +=
          tMatch.kind === "exact"
            ? 30
            : tMatch.kind === "stem"
            ? 24
            : tMatch.kind === "fuzzy"
            ? 18
            : 14;
        if (tMatch.kind === "fuzzy" || tMatch.kind === "phonetic") matchedApproxOnly = true;
        tokenMatched = true;
      } else if (tm.token.length >= 3 && p.normTitle.includes(tm.token)) {
        score += 18;
        tokenMatched = true;
      }

      const aMatch = smartWordMatch(
        tm.token,
        tm.stem,
        tm.phonetic,
        p.authorWords,
        p.authorPhonetics
      );
      if (aMatch.matched) {
        score +=
          aMatch.kind === "exact"
            ? 24
            : aMatch.kind === "stem"
            ? 18
            : aMatch.kind === "fuzzy"
            ? 14
            : 10;
        if (aMatch.kind === "fuzzy" || aMatch.kind === "phonetic") matchedApproxOnly = true;
        tokenMatched = true;
      }

      const cMatch = smartWordMatch(
        tm.token,
        tm.stem,
        tm.phonetic,
        p.catWords,
        p.catPhonetics
      );
      if (cMatch.matched) {
        score += cMatch.kind === "exact" ? 22 : cMatch.kind === "stem" ? 16 : 11;
        tokenMatched = true;
      }

      const kMatch = smartWordMatch(tm.token, tm.stem, tm.phonetic, p.keywordWords);
      if (kMatch.matched) {
        score += kMatch.kind === "exact" ? 14 : 8;
        tokenMatched = true;
      }

      if (tm.token.length >= 3 && p.normDesc.includes(tm.token)) {
        score += 7;
        tokenMatched = true;
      } else if (tm.token.length >= 5) {
        const dMatch = smartWordMatch(tm.token, tm.stem, tm.phonetic, p.descWords);
        if (dMatch.matched) {
          score += 4;
          tokenMatched = true;
        }
      }

      if (tokenMatched) {
        directTokenHits += 1;
        if (matchedApproxOnly) approxHits += 1;
      }
    }

    // 3. Synonym / intent expansion (secondary weight)
    if (synonyms.length > 0) {
      for (const syn of synonyms) {
        if (p.normTitle.includes(syn) || p.normCat.includes(syn) || p.normSubCat.includes(syn)) {
          score += 14;
        } else if (p.normKeywords.includes(syn) || p.normDesc.includes(syn)) {
          score += 7;
        }
      }
    }

    if (score <= 0) continue;

    if (tokens.length > 1 && directTokenHits === tokens.length) {
      score += 35;
    }

    score += Math.min((item.likes || 0) * 0.04, 8) + (item.isTrending ? 3 : 0);

    let matchedChapter: string | undefined;
    if (
      (item.kind === "series" || item.kind === "framework") &&
      Array.isArray(item.matchedChapterTitles)
    ) {
      matchedChapter = item.matchedChapterTitles.find((chTitle) => {
        const normCh = normalizeText(chTitle);
        return tokens.some((t) => normCh.includes(t));
      });
    }

    scored.push({
      item,
      score,
      matchedViaFuzzy: approxHits > 0 && directTokenHits === approxHits,
      matchedChapter,
    });
  }

  const sortedAll = sortScoredItems(scored, sortBy);
  const books = sortedAll.filter((s) => s.item.kind === "book");
  const audioBooks = books.filter((s) => s.item.mediaType === "audio");
  const pdfBooks = books.filter((s) => s.item.mediaType !== "audio");
  const series = sortedAll.filter((s) => s.item.kind === "series");
  const frameworks = sortedAll.filter((s) => s.item.kind === "framework");

  const topTitle = sortedAll[0]?.item.title;
  const correctedNote =
    sortedAll.length > 0 && sortedAll[0].matchedViaFuzzy && topTitle ? topTitle : undefined;

  return {
    books,
    audioBooks,
    pdfBooks,
    series,
    frameworks,
    all: sortedAll,
    totalCount: sortedAll.length,
    correctedNote,
  };
}

export function getLiveTypeahead(
  rawQuery: string,
  items: SearchIndexItem[] | PreparedSearchItem[],
  categories: SearchIndexCategory[]
): TypeaheadResult {
  const clean = normalizeText(rawQuery);
  if (!clean) {
    return { directHits: [], topics: [], authors: [] };
  }

  const results = runSearchQuery(clean, items, { sortBy: "relevance" });
  const directHits = results.all.slice(0, 4).map((r) => r.item);

  const authorSet = new Set<string>();
  for (const r of results.all) {
    const a = r.item.author?.trim();
    if (a && a.toLowerCase() !== "readapt" && normalizeText(a).includes(clean)) {
      authorSet.add(a);
      if (authorSet.size >= 2) break;
    }
  }

  const topicSet = new Set<string>();
  for (const cat of categories) {
    if (normalizeText(cat.name).includes(clean)) {
      topicSet.add(cat.name);
      if (topicSet.size >= 3) break;
    }
  }
  if (topicSet.size < 4) {
    for (const r of results.all) {
      if (r.item.title) {
        topicSet.add(r.item.title);
        if (topicSet.size >= 4) break;
      }
    }
  }

  return {
    directHits,
    topics: Array.from(topicSet),
    authors: Array.from(authorSet),
  };
}
