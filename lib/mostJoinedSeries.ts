// File: lib/mostJoinedSeries.ts
// Lightweight in-memory tracker for the single most-joined series.
// Zero network / DB calls: purely derived from already-fetched series payloads.

export const getSeriesJoinedCount = (series: any): number => {
  if (!series) return 0;
  if (typeof series.joinedCount === "number" && Number.isFinite(series.joinedCount)) {
    return Math.max(0, series.joinedCount);
  }
  if (Array.isArray(series.joinedBy)) return series.joinedBy.length;
  if (typeof series.joinedBy === "number" && Number.isFinite(series.joinedBy)) {
    return Math.max(0, series.joinedBy);
  }
  if (Array.isArray(series.usersJoined)) return series.usersJoined.length;
  return 0;
};

let cachedMostJoinedId: string | null = null;
let cachedMostJoinedCount = 0;

/**
 * Purely computes the single winning series ID from an already-fetched list.
 * Deterministic tie-breaker: highest joined count wins; on tie, lexicographically
 * smallest ID wins so strictly ONE series ever receives the badge.
 */
export const computeMostJoinedSeriesId = (
  list: any[] | null | undefined
): string | null => {
  if (!Array.isArray(list) || list.length === 0) return null;

  let winnerId: string | null = null;
  let winnerCount = 0;

  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (!item) continue;
    const rawId = item._id || item.id;
    if (!rawId) continue;
    const id = String(rawId);
    const count = getSeriesJoinedCount(item);

    if (
      count > winnerCount ||
      (count > 0 && count === winnerCount && (winnerId === null || id < winnerId))
    ) {
      winnerId = id;
      winnerCount = count;
    }
  }

  return winnerCount > 0 ? winnerId : null;
};

/**
 * Syncs the cached global leader from an already-fetched list.
 * - Pass `authoritative: true` when the list represents the full catalog (e.g. AllSeries).
 * - Otherwise it only updates if no leader exists yet or a strictly higher count is seen,
 *   preventing filtered/search subsets from wrongly stealing the badge.
 */
export const syncMostJoinedFromList = (
  list: any[] | null | undefined,
  options?: { authoritative?: boolean }
): string | null => {
  if (!Array.isArray(list) || list.length === 0) {
    return cachedMostJoinedId;
  }

  let winnerId: string | null = null;
  let winnerCount = 0;

  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (!item) continue;
    const rawId = item._id || item.id;
    if (!rawId) continue;
    const id = String(rawId);
    const count = getSeriesJoinedCount(item);

    if (
      count > winnerCount ||
      (count > 0 && count === winnerCount && (winnerId === null || id < winnerId))
    ) {
      winnerId = id;
      winnerCount = count;
    }
  }

  if (options?.authoritative) {
    cachedMostJoinedId = winnerCount > 0 ? winnerId : null;
    cachedMostJoinedCount = winnerCount;
  } else if (
    winnerCount > 0 &&
    (cachedMostJoinedId === null ||
      winnerCount > cachedMostJoinedCount ||
      (winnerCount === cachedMostJoinedCount &&
        (winnerId as string) < cachedMostJoinedId))
  ) {
    cachedMostJoinedId = winnerId;
    cachedMostJoinedCount = winnerCount;
  }

  return cachedMostJoinedId;
};

/**
 * Updates the cached leader when a single series' count is updated locally
 * (e.g. join/exit on SeriesOverview) without hitting the DB again.
 */
export const updateMostJoinedWithSingle = (
  id: string | null | undefined,
  count: number
): void => {
  if (!id || !Number.isFinite(count)) return;
  const normalizedId = String(id);
  const safeCount = Math.max(0, count);

  if (safeCount > cachedMostJoinedCount) {
    cachedMostJoinedId = normalizedId;
    cachedMostJoinedCount = safeCount;
  } else if (normalizedId === cachedMostJoinedId) {
    cachedMostJoinedCount = safeCount;
  }
};

export const getMostJoinedSeriesId = (): string | null => cachedMostJoinedId;

export const isMostJoinedSeries = (
  id: string | null | undefined,
  explicitFlag?: boolean
): boolean => {
  if (explicitFlag === true) return true;
  if (!id || !cachedMostJoinedId) return false;
  return String(id) === cachedMostJoinedId;
};
