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

// Intent & synonym map so topic queries still find relevant books/series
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

function tokenize(str: string): string[] {
  const norm = normalizeText(str);
  if (!norm) return [];
  const raw = norm.split(" ").filter(Boolean);
  const meaningful = raw.filter((t) => !STOP_WORDS.has(t));
  return meaningful.length > 0 ? meaningful : raw;
}

// Fast bounded Levenshtein distance with early exit
function editDistanceBounded(a: string, b: string, maxDist: number): number {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (a === b) return 0;

  let prev = new Array(lb + 1);
  let curr = new Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;

  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lb];
}

function fuzzyWordMatch(token: string, words: string[]): { matched: boolean; exact: boolean; bestWord?: string } {
  if (!token || words.length === 0) return { matched: false, exact: false };

  for (const w of words) {
    if (w === token || w.startsWith(token)) {
      return { matched: true, exact: true, bestWord: w };
    }
  }

  // Only allow fuzzy edits on tokens of length >= 4 to avoid noisy false positives
  if (token.length < 4) return { matched: false, exact: false };

  const maxEdits = token.length >= 7 ? 2 : 1;
  let bestDist = maxEdits + 1;
  let bestWord: string | undefined;

  for (const w of words) {
    if (w.length < 3) continue;
    // Compare against full word, and also against prefix slice when word is longer
    let dist = editDistanceBounded(token, w, maxEdits);
    if (dist > maxEdits && w.length > token.length) {
      dist = editDistanceBounded(token, w.slice(0, token.length), maxEdits);
    }
    if (dist < bestDist) {
      bestDist = dist;
      bestWord = w;
      if (dist === 1) break;
    }
  }

  return {
    matched: bestDist <= maxEdits,
    exact: false,
    bestWord,
  };
}

function expandSynonyms(tokens: string[]): string[] {
  const expanded = new Set<string>();
  for (const t of tokens) {
    const syns = SYNONYM_MAP[t];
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

export function runSearchQuery(
  rawQuery: string,
  items: SearchIndexItem[],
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

  const tokens = tokenize(cleanQuery);
  const synonyms = expandSynonyms(tokens);
  const freeOnly = Boolean(options?.freeOnly);
  const sortBy = options?.sortBy || "relevance";

  const scored: ScoredSearchItem[] = [];

  for (const item of items) {
    if (freeOnly && item.forPlan > 0) continue;

    const normTitle = normalizeText(item.title);
    const normAuthor = normalizeText(item.author);
    const normCat = normalizeText(item.categoryName);
    const normSubCat = normalizeText(item.subCategoryName);
    const normKeywords = normalizeText(item.keywords);
    const normDesc = normalizeText(item.shortDesc);

    const titleWords = normTitle.split(" ").filter(Boolean);
    const authorWords = normAuthor.split(" ").filter(Boolean);
    const catWords = `${normCat} ${normSubCat}`.split(" ").filter(Boolean);
    const keywordWords = normKeywords.split(" ").filter(Boolean);
    const descWords = normDesc.split(" ").filter(Boolean);

    let score = 0;
    let directTokenHits = 0;
    let fuzzyHits = 0;

    // 1. Phrase-level boosts
    if (normTitle === cleanQuery) score += 150;
    else if (normTitle.startsWith(cleanQuery)) score += 95;
    else if (normTitle.includes(cleanQuery)) score += 70;

    if (normAuthor === cleanQuery) score += 85;
    else if (normAuthor.includes(cleanQuery)) score += 50;

    if (normCat === cleanQuery || normSubCat === cleanQuery) score += 65;

    // 2. Token-level weighted + fuzzy matching
    for (const token of tokens) {
      let tokenMatched = false;

      const tMatch = fuzzyWordMatch(token, titleWords);
      if (tMatch.matched) {
        score += tMatch.exact ? 30 : 16;
        if (!tMatch.exact) fuzzyHits += 1;
        tokenMatched = true;
      } else if (token.length >= 3 && normTitle.includes(token)) {
        score += 18;
        tokenMatched = true;
      }

      const aMatch = fuzzyWordMatch(token, authorWords);
      if (aMatch.matched) {
        score += aMatch.exact ? 24 : 13;
        if (!aMatch.exact) fuzzyHits += 1;
        tokenMatched = true;
      }

      const cMatch = fuzzyWordMatch(token, catWords);
      if (cMatch.matched) {
        score += cMatch.exact ? 22 : 11;
        if (!cMatch.exact) fuzzyHits += 1;
        tokenMatched = true;
      }

      const kMatch = fuzzyWordMatch(token, keywordWords);
      if (kMatch.matched) {
        score += kMatch.exact ? 14 : 7;
        tokenMatched = true;
      }

      if (token.length >= 3 && normDesc.includes(token)) {
        score += 7;
        tokenMatched = true;
      } else if (token.length >= 5) {
        const dMatch = fuzzyWordMatch(token, descWords);
        if (dMatch.matched) {
          score += 4;
          tokenMatched = true;
        }
      }

      if (tokenMatched) directTokenHits += 1;
    }

    // 3. Synonym / intent expansion (secondary weight)
    if (synonyms.length > 0) {
      for (const syn of synonyms) {
        if (normTitle.includes(syn) || normCat.includes(syn) || normSubCat.includes(syn)) {
          score += 14;
        } else if (normKeywords.includes(syn) || normDesc.includes(syn)) {
          score += 7;
        }
      }
    }

    if (score <= 0) continue;

    // Multi-word coverage bonus so items matching ALL query words outrank partial hits
    if (tokens.length > 1 && directTokenHits === tokens.length) {
      score += 35;
    }

    // Popularity tie-breaker
    score += Math.min((item.likes || 0) * 0.04, 8) + (item.isTrending ? 3 : 0);

    // Find which chapter inside a Series matched, if any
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
      matchedViaFuzzy: fuzzyHits > 0 && directTokenHits === fuzzyHits,
      matchedChapter,
    });
  }

  const sortedAll = sortScoredItems(scored, sortBy);
  const books = sortedAll.filter((s) => s.item.kind === "book");
  const audioBooks = books.filter((s) => s.item.mediaType === "audio");
  const pdfBooks = books.filter((s) => s.item.mediaType !== "audio");
  const series = sortedAll.filter((s) => s.item.kind === "series");
  const frameworks = sortedAll.filter((s) => s.item.kind === "framework");

  // If top results were matched via typo correction, show a gentle note
  const topTitle = sortedAll[0]?.item.title;
  const correctedNote =
    sortedAll.length > 0 && sortedAll[0].matchedViaFuzzy && topTitle
      ? topTitle
      : undefined;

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
  items: SearchIndexItem[],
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
  // Fill remaining topic slots with matching titles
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
