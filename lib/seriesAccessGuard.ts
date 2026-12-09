export interface SeriesGatePayload {
  seriesId: string;
  seriesTitle?: string;
  seriesType?: string;
  seriesCover?: string;
  chapterTitle?: string;
}

export interface ChapterSeriesInfo {
  seriesId: string;
  seriesTitle?: string;
  seriesType?: string;
  seriesCover?: string;
}

export interface SeriesAccessCheckResult {
  allowed: boolean;
  seriesId?: string;
  seriesTitle?: string;
  seriesType?: string;
  seriesCover?: string;
}

type SeriesGateListener = (payload: SeriesGatePayload | null) => void;

const listeners = new Set<SeriesGateListener>();
let currentGatePayload: SeriesGatePayload | null = null;

export const subscribeSeriesGate = (listener: SeriesGateListener): (() => void) => {
  listeners.add(listener);
  listener(currentGatePayload);
  return () => {
    listeners.delete(listener);
  };
};

export const openSeriesGateSheet = (payload: SeriesGatePayload): void => {
  currentGatePayload = payload;
  listeners.forEach((listener) => listener(currentGatePayload));
};

export const closeSeriesGateSheet = (): void => {
  if (!currentGatePayload) return;
  currentGatePayload = null;
  listeners.forEach((listener) => listener(null));
};

export const getJoinedSeriesId = (val: any): string => {
  if (!val) return "";
  if (typeof val === "string") return val.trim();
  if (typeof val === "object" && val._id) return String(val._id).trim();
  if (typeof val === "object" && val.id) return String(val.id).trim();
  return "";
};

export const extractChapterSeriesInfo = (
  chapter: any,
  explicitSeriesId?: string | null
): ChapterSeriesInfo | null => {
  if (!chapter && !explicitSeriesId) return null;

  const rawSeries = chapter?.series;
  if (rawSeries && typeof rawSeries === "object") {
    const id = String(rawSeries._id || rawSeries.id || "").trim();
    if (id) {
      return {
        seriesId: id,
        seriesTitle: rawSeries.title ? String(rawSeries.title).trim() : undefined,
        seriesType: rawSeries.type ? String(rawSeries.type).trim() : undefined,
        seriesCover: rawSeries.cover ? String(rawSeries.cover).trim() : undefined,
      };
    }
  }

  if (typeof rawSeries === "string" && rawSeries.trim()) {
    return {
      seriesId: rawSeries.trim(),
      seriesTitle: chapter?.seriesTitle ? String(chapter.seriesTitle).trim() : undefined,
      seriesType: chapter?.seriesType ? String(chapter.seriesType).trim() : undefined,
    };
  }

  const fallbackId = String(explicitSeriesId || chapter?.seriesId || "").trim();
  if (fallbackId) {
    return {
      seriesId: fallbackId,
      seriesTitle: chapter?.seriesTitle ? String(chapter.seriesTitle).trim() : undefined,
      seriesType: chapter?.seriesType ? String(chapter.seriesType).trim() : undefined,
    };
  }

  return null;
};

/**
 * Synchronous O(1) check — zero API calls, zero latency.
 * Returns { allowed: true } for standalone chapters or chapters belonging
 * to the user's currently joined series.
 */
export const canAccessChapter = (
  chapter: any,
  userJoinedSeries: any,
  explicitSeriesId?: string | null
): SeriesAccessCheckResult => {
  const info = extractChapterSeriesInfo(chapter, explicitSeriesId);
  if (!info || !info.seriesId) {
    return { allowed: true };
  }

  const joinedId = getJoinedSeriesId(userJoinedSeries);
  if (joinedId && joinedId === info.seriesId) {
    return {
      allowed: true,
      seriesId: info.seriesId,
      seriesTitle: info.seriesTitle,
      seriesType: info.seriesType,
      seriesCover: info.seriesCover,
    };
  }

  return {
    allowed: false,
    seriesId: info.seriesId,
    seriesTitle: info.seriesTitle,
    seriesType: info.seriesType,
    seriesCover: info.seriesCover,
  };
};

/**
 * Checks chapter membership synchronously. If blocked, opens the global
 * draggable SeriesGateSheet and returns `true` so callers can abort navigation.
 */
export const checkAndOpenSeriesGateIfBlocked = (
  chapter: any,
  userJoinedSeries: any,
  explicitSeriesId?: string | null
): boolean => {
  const result = canAccessChapter(chapter, userJoinedSeries, explicitSeriesId);
  if (result.allowed) return false;

  if (result.seriesId) {
    openSeriesGateSheet({
      seriesId: result.seriesId,
      seriesTitle: result.seriesTitle,
      seriesType: result.seriesType,
      seriesCover: result.seriesCover,
      chapterTitle: chapter?.title ? String(chapter.title).trim() : undefined,
    });
  }
  return true;
};
