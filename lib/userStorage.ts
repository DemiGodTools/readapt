import AsyncStorage from "@react-native-async-storage/async-storage";
import { DeviceEventEmitter, AppState } from "react-native";
import { IRecentRead } from "../types/Storage";
import { api, getIsNetworkConnected } from "./api";
import { flushSync, queueChapterProgress } from "./syncEngine";

// ⚡ In-Memory RAM Cache for O(1) instant zero-latency retrieval
const ramRecentReadsCache = new Map<string, IRecentRead[]>();

// In-flight Promise deduplication: prevents multiple components firing identical requests
const inFlightCloudRequests = new Map<string, Promise<IRecentRead[]>>();

// Cloud sync throttling state
interface PendingCloudSync {
  chapterId: string;
  readtill: string;
  total: string;
  timer?: ReturnType<typeof setTimeout>;
  lastSyncedAt: number;
}
const pendingSyncMap = new Map<string, PendingCloudSync>();
const MIN_CLOUD_SYNC_INTERVAL_MS = 15000; // Throttle MongoDB writes to at most once per 15s per chapter

/**
 * Resolves the canonical user ID for persistent storage isolation.
 */
let cachedResolvedUserId: string | null = null;

const RECENT_READS_LIMIT = 20;

export const resetUserStorageCache = () => {
  cachedResolvedUserId = null;
  ramRecentReadsCache.clear();
  pendingSyncMap.forEach((entry) => {
    if (entry.timer) clearTimeout(entry.timer);
  });
  pendingSyncMap.clear();
};

export const clearUserRecentReadsStorage = async (userId?: string): Promise<void> => {
  const keysToRemove = new Set<string>([
    "recentReads",
    getRecentReadsKey("guest"),
    OFFLINE_PROGRESS_QUEUE_KEY,
  ]);
  if (userId) keysToRemove.add(getRecentReadsKey(userId));
  if (cachedResolvedUserId) keysToRemove.add(getRecentReadsKey(cachedResolvedUserId));
  resetUserStorageCache();
  await Promise.all(
    Array.from(keysToRemove).map((k) => AsyncStorage.removeItem(k).catch(() => {}))
  );
};

const getEntryId = (item: any): string => {
  return String(item?.content?._id || item?.content?.id || item?.chapter?._id || item?.chapter || item?.content || "");
};

const getEntryTimestamp = (item: any): number => {
  const ms = item?.readAt ? Date.parse(String(item.readAt)) : NaN;
  return Number.isFinite(ms) ? ms : 0;
};

const readOfflineQueueMap = async (): Promise<Record<string, any>> => {
  try {
    const raw = await AsyncStorage.getItem(OFFLINE_PROGRESS_QUEUE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

const mergeRecentReadsPreservingNewer = (
  serverList: IRecentRead[],
  localList: IRecentRead[],
  queuedMap: Record<string, any>
): IRecentRead[] => {
  const merged = new Map<string, IRecentRead>();

  for (const sItem of serverList) {
    const id = getEntryId(sItem);
    if (id) merged.set(id, sItem);
  }

  for (const lItem of localList) {
    const id = getEntryId(lItem);
    if (!id) continue;
    const existing = merged.get(id);
    if (!existing) {
      merged.set(id, lItem);
      continue;
    }
    const isQueuedOffline = Boolean(queuedMap[id]);
    const localTime = getEntryTimestamp(lItem);
    const serverTime = getEntryTimestamp(existing);
    if (isQueuedOffline || localTime >= serverTime) {
      merged.set(id, lItem);
    }
  }

  return Array.from(merged.values())
    .sort((a, b) => getEntryTimestamp(b) - getEntryTimestamp(a))
    .slice(0, RECENT_READS_LIMIT);
};

/**
 * Instantly hydrates recent reads into memory and disk from the backend user object,
 * without overwriting fresher local or offline-queued reading progress.
 */
export const hydrateRecentReadsFromUser = async (userId: string, userRecentReads: any[]) => {
  if (!userId || !Array.isArray(userRecentReads) || userRecentReads.length === 0) return;
  const key = getRecentReadsKey(userId);
  const formatted: IRecentRead[] = userRecentReads
    .filter((r) => Boolean(r?.chapter || r?.content))
    .map((r) => ({
      content: r.chapter || r.content,
      readtill: String(r.readtill || "1"),
      total: String(r.total || "1"),
      readAt: r.readAt ? new Date(r.readAt).toISOString() : new Date().toISOString(),
    }));
  if (formatted.length > 0) {
    let existingLocal: IRecentRead[] = ramRecentReadsCache.get(key) || [];
    if (existingLocal.length === 0) {
      try {
        const raw = await AsyncStorage.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) existingLocal = parsed;
        }
      } catch {}
    }
    const queuedMap = await readOfflineQueueMap();
    const merged = mergeRecentReadsPreservingNewer(formatted, existingLocal, queuedMap);
    ramRecentReadsCache.set(key, merged);
    await AsyncStorage.setItem(key, JSON.stringify(merged)).catch(() => {});
  }
};

export const resolveCanonicalUserId = async (providedUserId?: string): Promise<string> => {
  if (providedUserId && providedUserId !== "guest" && providedUserId !== "undefined") {
    cachedResolvedUserId = providedUserId;
    return providedUserId;
  }
  if (cachedResolvedUserId) return cachedResolvedUserId;

  try {
    const raw = await AsyncStorage.getItem("cached_user_profile");
    if (raw) {
      const u = JSON.parse(raw);
      const id = String(u?._id || u?.id || u?.userId || u?.email || "").trim();
      if (id) {
        cachedResolvedUserId = id;
        return id;
      }
    }
  } catch {}

  return "guest";
};

/**
 * Returns a user-scoped key for recent reads storage.
 */
export const getRecentReadsKey = (userId?: string): string => {
  const cleanId = userId && userId !== "undefined" ? userId : (cachedResolvedUserId || "guest");
  return `recentReads_${cleanId}`;
};

/**
 * Returns user-scoped recent reads.
 * 1. Reads from ultra-fast O(1) RAM cache (0ms).
 * 2. Reads from AsyncStorage if cold.
 * 3. Deduplicates cloud requests and syncs with cloud MongoDB.
 */
export const getRecentReads = async (userId?: string, forceSync = false): Promise<IRecentRead[]> => {
  try {
    const resolvedUid = await resolveCanonicalUserId(userId);
    const key = getRecentReadsKey(resolvedUid);

    // 1. RAM Cache Hit (Instant response, zero AsyncStorage overhead)
    if (!forceSync && ramRecentReadsCache.has(key)) {
      const ramData = ramRecentReadsCache.get(key);
      if (ramData && ramData.length > 0) {
        return ramData;
      }
    }

    // 2. AsyncStorage Local Persistence Hit
    let localReads: IRecentRead[] = [];
    try {
      const raw = await AsyncStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          localReads = parsed;
          ramRecentReadsCache.set(key, localReads);
          if (!forceSync) return localReads;
        }
      }
    } catch {}

    // If guest or no network needed, return local reads
    if (resolvedUid === "guest") {
      return localReads;
    }

    // 3. Deduplicated Cloud Sync from MongoDB
    if (inFlightCloudRequests.has(key)) {
      return inFlightCloudRequests.get(key)!;
    }

    const cloudFetchPromise = (async () => {
      try {
        const res = await api.get("/recent-reads", { timeout: 7000 });
        if (res.data?.success && Array.isArray(res.data?.data)) {
          const serverReads: IRecentRead[] = res.data.data;
          const queuedMap = await readOfflineQueueMap();
          const mergedList =
            serverReads.length > 0
              ? mergeRecentReadsPreservingNewer(serverReads, localReads, queuedMap)
              : localReads.filter((item) => Boolean(queuedMap[getEntryId(item)]));
          ramRecentReadsCache.set(key, mergedList);
          await AsyncStorage.setItem(key, JSON.stringify(mergedList)).catch(() => {});
          return mergedList;
        }
      } catch {}

      ramRecentReadsCache.set(key, localReads);
      return localReads;
    })().finally(() => {
      inFlightCloudRequests.delete(key);
    });

    inFlightCloudRequests.set(key, cloudFetchPromise);
    return cloudFetchPromise;
  } catch (error) {
    console.warn("Failed to load user recent reads:", error);
    return [];
  }
};

/**
 * Local-only (0ms RAM -> AsyncStorage fallback) lookup for a chapter's saved position.
 * Never blocks on a network /recent-reads fetch so audio playback starts immediately.
 */
export const getChapterProgressLocal = async (
  chapterId: string,
  userId?: string
): Promise<number> => {
  const id = String(chapterId || "").trim();
  if (!id) return 0;
  try {
    const key = getRecentReadsKey(userId);
    const ram = ramRecentReadsCache.get(key);
    if (ram && ram.length > 0) {
      const hit = ram.find((r) => getEntryId(r) === id);
      const parsed = hit ? parseInt(String(hit.readtill || "0"), 10) : 0;
      return !isNaN(parsed) && parsed > 0 ? parsed : 0;
    }
    const raw = await AsyncStorage.getItem(key);
    if (raw) {
      const parsedList = JSON.parse(raw);
      if (Array.isArray(parsedList) && parsedList.length > 0) {
        ramRecentReadsCache.set(key, parsedList);
        const hit = parsedList.find((r: IRecentRead) => getEntryId(r) === id);
        const parsed = hit ? parseInt(String(hit.readtill || "0"), 10) : 0;
        return !isNaN(parsed) && parsed > 0 ? parsed : 0;
      }
    }
  } catch {}
  return 0;
};

/**
 * Saves an audio position into the stored recent-reads entry for a chapter.
 * Works without the player screen mounted: the mini player, background playback
 * and app close all use it. The network write goes through the batched sync
 * buffer, so this is safe to call often and while offline.
 */
export const savePlaybackProgress = async (
  chapterId: string,
  seconds: number,
  totalSeconds?: number
): Promise<void> => {
  const id = String(chapterId || "").trim();
  const pos = Math.max(0, Math.floor(Number(seconds) || 0));
  if (!id || pos <= 0) return;
  try {
    const resolvedUid = await resolveCanonicalUserId();
    const key = getRecentReadsKey(resolvedUid);
    let reads: IRecentRead[] = ramRecentReadsCache.get(key) || [];
    if (reads.length === 0) {
      try {
        const raw = await AsyncStorage.getItem(key);
        const parsed = raw ? JSON.parse(raw) : null;
        if (Array.isArray(parsed)) reads = parsed;
      } catch {}
    }
    const idx = reads.findIndex((item) => getEntryId(item) === id);
    const total = Math.max(0, Math.floor(Number(totalSeconds) || 0));

    // Even if local list doesn't have metadata (e.g. deep-link / mini-player),
    // still queue server progress so playback position is not lost.
    if (idx < 0) {
      if (resolvedUid !== "guest") {
        void queueChapterProgress(id, String(pos), total > 0 ? String(total) : "1");
      }
      return;
    }

    const next = reads.slice();
    next[idx] = {
      ...next[idx],
      readtill: String(pos),
      total: total > 0 ? String(total) : next[idx].total,
      readAt: new Date().toISOString(),
    };

    ramRecentReadsCache.set(key, next);
    AsyncStorage.setItem(key, JSON.stringify(next)).catch(() => {});
    DeviceEventEmitter.emit("RECENT_READS_UPDATED", next);

    if (resolvedUid !== "guest") {
      void queueChapterProgress(
        id,
        String(pos),
        total > 0 ? String(total) : String(next[idx].total || "1")
      );
    }
  } catch {}
};

const OFFLINE_PROGRESS_QUEUE_KEY = "@readapt_offline_progress_queue_v1";

let inFlightQueueFlush: Promise<void> | null = null;

/**
 * Flushes any progress writes that failed while offline once connectivity returns.
 */
export const flushOfflineProgressQueue = async (): Promise<void> => {
  if (inFlightQueueFlush) return inFlightQueueFlush;
  inFlightQueueFlush = (async () => {
    try {
      // Move any legacy queued progress into the batched sync buffer, then push
      // everything with a single /sync call instead of one request per chapter.
      const queue = await readOfflineQueueMap();
      const entries = Object.values(queue) as Array<{
        chapterId: string;
        readtill: string;
        total: string;
        updatedAt?: number;
      }>;

      if (entries.length > 0) {
        // Oldest first so server recentReads order puts the most recent book on top
        entries.sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
        for (const item of entries) {
          if (!item?.chapterId) continue;
          await queueChapterProgress(
            String(item.chapterId),
            String(item.readtill || "1"),
            String(item.total || "1")
          );
        }
        await AsyncStorage.removeItem(OFFLINE_PROGRESS_QUEUE_KEY).catch(() => {});
      }

      await flushSync();
    } catch {}
  })().finally(() => {
    inFlightQueueFlush = null;
  });
  return inFlightQueueFlush;
};

/**
 * Dispatches the throttled background network write to MongoDB.
 * Persists failed writes to the offline retry queue so progress is never lost.
 */
const executeCloudProgressSync = (chapterId: string, readtill: string, total: string) => {
  if (!chapterId) return;
  // Buffered in the sync engine (persisted to AsyncStorage), so this works
  // offline too and reaches the server with the next batched /sync call.
  void queueChapterProgress(String(chapterId), String(readtill || "1"), String(total || "1"));
};

/**
 * Flush any pending cloud sync writes immediately (e.g. before app backgrounding or screen exit).
 */
export const flushPendingRecentReadsSync = () => {
  pendingSyncMap.forEach((entry, chapterId) => {
    if (entry.timer) clearTimeout(entry.timer);
    executeCloudProgressSync(chapterId, entry.readtill, entry.total);
  });
  pendingSyncMap.clear();
  void flushSync();
};

// Auto-flush pending progress when app transitions to background
try {
  AppState.addEventListener("change", (state) => {
    if (state.match(/inactive|background/)) {
      flushPendingRecentReadsSync();
    }
  });
} catch (_) {}

/**
 * Saves recent reads scoped to a user and syncs with cloud MongoDB.
 * Uses smart throttling: local state updates in 0ms, server writes are batched.
 */
export const saveRecentReads = async (
  userId: string | undefined,
  reads: IRecentRead[],
  options?: { immediateSync?: boolean }
): Promise<void> => {
  try {
    const resolvedUid = await resolveCanonicalUserId(userId);
    const key = getRecentReadsKey(resolvedUid);
    const cappedReads = Array.isArray(reads) ? reads.slice(0, RECENT_READS_LIMIT) : [];

    // 1. Instant RAM Cache Update
    ramRecentReadsCache.set(key, cappedReads);

    // 2. Fast Asynchronous Storage Persistence
    AsyncStorage.setItem(key, JSON.stringify(cappedReads)).catch(() => {});

    // 3. Emit local real-time event for UI listeners
    DeviceEventEmitter.emit("RECENT_READS_UPDATED", cappedReads);

    // 4. Smart Throttled Cross-Device Cloud Sync
    if (resolvedUid !== "guest" && cappedReads.length > 0) {
      const latest = cappedReads[0];
      const rawCId = latest?.content?._id || (latest?.content as any)?.id || latest?.content;
      const chapterId = rawCId ? String(rawCId) : "";

      if (chapterId) {
        const readtill = String(latest.readtill || "1");
        const total = String(latest.total || "1");
        const now = Date.now();

        if (options?.immediateSync || !getIsNetworkConnected()) {
          const pending = pendingSyncMap.get(chapterId);
          if (pending?.timer) clearTimeout(pending.timer);
          pendingSyncMap.delete(chapterId);
          executeCloudProgressSync(chapterId, readtill, total);
          return;
        }

        const existing = pendingSyncMap.get(chapterId);
        const timeSinceLastSync = existing ? now - existing.lastSyncedAt : Number.MAX_SAFE_INTEGER;

        if (!existing || timeSinceLastSync >= MIN_CLOUD_SYNC_INTERVAL_MS) {
          // Time window satisfied: send write now
          if (existing?.timer) clearTimeout(existing.timer);
          pendingSyncMap.set(chapterId, {
            chapterId,
            readtill,
            total,
            lastSyncedAt: now,
          });
          executeCloudProgressSync(chapterId, readtill, total);
        } else {
          // Inside throttle window: schedule trailing-edge debounced update
          if (existing.timer) clearTimeout(existing.timer);
          existing.readtill = readtill;
          existing.total = total;
          existing.timer = setTimeout(() => {
            const current = pendingSyncMap.get(chapterId);
            if (current) {
              pendingSyncMap.delete(chapterId);
              executeCloudProgressSync(chapterId, current.readtill, current.total);
            }
          }, 3500); // 3.5s trailing edge
        }
      }
    }
  } catch (error) {
    console.warn("Failed to save user recent reads:", error);
  }
};
