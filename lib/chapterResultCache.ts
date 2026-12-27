import AsyncStorage from "@react-native-async-storage/async-storage";

export interface CachedChapterResult {
  chapterId: string;
  totalQuestions: number;
  correctCount: number;
  accuracy: number;
  updatedAt: number;
}

const KEY_PREFIX = "@chapter_result_map_";
const ramResultCache = new Map<string, Record<string, CachedChapterResult>>();

const getUserKey = (userId?: string | null) =>
  `${KEY_PREFIX}${String(userId || "guest").trim() || "guest"}`;

/**
 * Saves exact pre-computed marks/accuracy for a completed chapter locally
 * (RAM + AsyncStorage). Enables 0ms, zero-DB-request View Result sheets
 * that scale cleanly to any number of concurrent users.
 */
export async function saveChapterResultLocal(
  userId: string | null | undefined,
  chapterId: string | null | undefined,
  totalQuestions: number,
  correctCount: number
): Promise<void> {
  const cleanId = String(chapterId || "").trim();
  if (!cleanId || totalQuestions <= 0) return;

  const safeTotal = Math.max(1, Math.round(totalQuestions));
  const safeCorrect = Math.max(0, Math.min(safeTotal, Math.round(correctCount)));
  const accuracy = Math.round((safeCorrect / safeTotal) * 100);

  const key = getUserKey(userId);
  const entry: CachedChapterResult = {
    chapterId: cleanId,
    totalQuestions: safeTotal,
    correctCount: safeCorrect,
    accuracy,
    updatedAt: Date.now(),
  };

  let existing = ramResultCache.get(key);
  if (!existing) {
    try {
      const raw = await AsyncStorage.getItem(key);
      existing = raw ? JSON.parse(raw) : {};
    } catch {
      existing = {};
    }
  }

  const nextMap = { ...(existing || {}), [cleanId]: entry };
  ramResultCache.set(key, nextMap);

  try {
    await AsyncStorage.setItem(key, JSON.stringify(nextMap));
  } catch {}
}

/** Synchronous O(1) RAM lookup (0ms). */
export function getCachedChapterResultsSync(
  userId?: string | null
): Record<string, CachedChapterResult> {
  return ramResultCache.get(getUserKey(userId)) || {};
}

/** Hydrates RAM cache from AsyncStorage (still 0 DB calls). */
export async function loadChapterResultsLocal(
  userId?: string | null
): Promise<Record<string, CachedChapterResult>> {
  const key = getUserKey(userId);
  const inRam = ramResultCache.get(key);
  if (inRam) return inRam;

  try {
    const raw = await AsyncStorage.getItem(key);
    const parsed: Record<string, CachedChapterResult> = raw ? JSON.parse(raw) : {};
    ramResultCache.set(key, parsed);
    return parsed;
  } catch {
    return {};
  }
}
