import { publicApi } from "./api";

const SERIES_INDEX_TTL_MS = 5 * 60 * 1000;

export type ResolvedOwnerSeries = {
  _id: string;
  title?: string;
  type?: string;
  cover?: string;
  chapters?: any[];
};

let cachedChapterToSeriesMap: Map<string, ResolvedOwnerSeries> | null = null;
let cachedAt = 0;
let inflightPromise: Promise<Map<string, ResolvedOwnerSeries>> | null = null;

const buildMap = (seriesList: any[]): Map<string, ResolvedOwnerSeries> => {
  const map = new Map<string, ResolvedOwnerSeries>();
  if (!Array.isArray(seriesList)) return map;

  for (const s of seriesList) {
    if (!s || !s._id) continue;
    const owner: ResolvedOwnerSeries = {
      _id: String(s._id),
      title: s.title,
      type: s.type,
      cover: s.cover,
      chapters: Array.isArray(s.chapters) ? s.chapters : [],
    };
    const entries = Array.isArray(s.chapters) ? s.chapters : [];
    for (const entry of entries) {
      const model =
        typeof entry?.contentModel === "string"
          ? entry.contentModel.trim().toLowerCase()
          : "";
      if (model === "question") continue;
      const ch = entry?.content;
      const chId =
        ch && typeof ch === "object"
          ? String(ch._id || ch.id || "").trim()
          : String(ch || "").trim();
      if (chId && !map.has(chId)) {
        map.set(chId, owner);
      }
    }
  }
  return map;
};

/**
 * Resolves the owning series for a chapter ID using the public CDN-cached
 * `/api/series` index. Handles chapters whose DB document has `series: null`
 * even when referenced inside a Series' `chapters[]` array (and works even
 * before backend changes are deployed).
 */
export const resolveOwningSeriesForChapter = async (
  chapterId?: string | null
): Promise<ResolvedOwnerSeries | null> => {
  const cleanId = String(chapterId || "").trim();
  if (!cleanId) return null;

  if (cachedChapterToSeriesMap && Date.now() - cachedAt < SERIES_INDEX_TTL_MS) {
    return cachedChapterToSeriesMap.get(cleanId) || null;
  }

  if (!inflightPromise) {
    inflightPromise = publicApi
      .get("/series", { timeout: 8000 })
      .then((res) => {
        const list = res?.data?.data;
        const map = buildMap(Array.isArray(list) ? list : []);
        cachedChapterToSeriesMap = map;
        cachedAt = Date.now();
        return map;
      })
      .catch(() => {
        return cachedChapterToSeriesMap || new Map<string, ResolvedOwnerSeries>();
      })
      .finally(() => {
        inflightPromise = null;
      });
  }

  const map = await inflightPromise;
  return map.get(cleanId) || null;
};

/** Synchronous cache peek (zero latency when index is already warm). */
export const getCachedOwningSeriesForChapter = (
  chapterId?: string | null
): ResolvedOwnerSeries | null => {
  const cleanId = String(chapterId || "").trim();
  if (!cleanId || !cachedChapterToSeriesMap) return null;
  return cachedChapterToSeriesMap.get(cleanId) || null;
};
